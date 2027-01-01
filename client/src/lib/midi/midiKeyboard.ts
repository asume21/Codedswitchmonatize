/** Plays what the MIDI keyboard plays: one sound per key, held as long as the key is. */
import { create } from 'zustand';
import { getAudioContext } from '@/lib/audioContext';
import { realisticAudio } from '@/lib/realisticAudio';
import { connectMidiIfAllowed, noteNameOf, onMidi, type MidiEvent } from './midiInput';
import { isKnobMapped, knobId } from './midiLearn';

export interface MidiSettings {
  currentInstrument: string;
  /** 0 to 1. */
  volume: number;
  sustain: boolean;
  bend: boolean;
  modulation: boolean;
  /** 1 to 16, or 0 for all. */
  channel: number;
}
const DEFAULTS: MidiSettings = { currentInstrument: 'piano', volume: 0.6, sustain: true, bend: true, modulation: true, channel: 0 };
const SETTINGS_KEY = 'midi-keyboard-settings';

function savedSettings(): MidiSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    const settings = { ...DEFAULTS };
    if (typeof saved.volume === 'number' && saved.volume >= 0 && saved.volume <= 1) settings.volume = saved.volume;
    for (const key of ['sustain', 'bend', 'modulation'] as const) if (typeof saved[key] === 'boolean') settings[key] = saved[key];
    return settings;
  } catch { return { ...DEFAULTS }; }
}

interface MidiKeyboard {
  settings: MidiSettings;
  /** Keys that are down now. */
  activeNotes: ReadonlySet<number>;
  /** The pads (channel 10) hit so far, newest last, and the ones down now. */
  pads: readonly number[];
  activePads: ReadonlySet<number>;
  /** The knob or slider moved last, and where each one is, by knobId. */
  lastKnob: { id: number; value: number } | null;
  knobs: Readonly<Record<number, number>>;
  /** While the Beat Lab is up, it plays the notes as drums. */
  drumMode: boolean;
}

export const useMidiKeyboard = create<MidiKeyboard>(() => ({
  settings: savedSettings(), activeNotes: new Set(), pads: [], activePads: new Set(),
  lastKnob: null, knobs: {}, drumMode: false,
}));

export function changeMidiSettings(change: Partial<MidiSettings>): void {
  const settings = { ...useMidiKeyboard.getState().settings, ...change };
  useMidiKeyboard.setState({ settings });
  if (!settings.sustain) liftPedal();
  const { volume, sustain, bend, modulation } = settings;
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ volume, sustain, bend, modulation })); } catch { /* storage full */ }
}

export function setMidiDrumMode(drumMode: boolean): void {
  useMidiKeyboard.setState({ drumMode });
}

/** Is this event on the channel the player picked? Pads always count. */
export function onChosenChannel(event: MidiEvent): boolean {
  const { channel } = useMidiKeyboard.getState().settings;
  return !('channel' in event) || channel === 0 || event.channel === DRUM_CHANNEL || event.channel === channel - 1;
}

const DRUM_CHANNEL = 9;
/** Longer than any sample. The key coming up is what ends a note. */
const HOLD_SECONDS = 30;
const RELEASE_SECONDS = 0.12;
const BEND_CENTS = 200;
const VIBRATO_CENTS = 40;

interface Held { name: string; octave: number; instrument: string; started: boolean; keyUp: boolean; released: boolean }
const held = new Map<number, Held>();
let pedalDown = false;
let bend = 0;
let modulation = 0;
let vibrato: { wave: OscillatorNode; depth: GainNode } | null = null;

const sourcesOf = (key: Held) => realisticAudio.heldSources(key.name, key.octave, key.instrument);

/** Pitch wheel and mod wheel, on what is sounding. */
function shape(key: Held, isNew = false): void {
  for (const source of sourcesOf(key)) {
    source.detune?.setTargetAtTime(bend * BEND_CENTS, source.context.currentTime, 0.005);
    if (isNew && vibrato && source.detune) vibrato.depth.connect(source.detune);
  }
}

function setVibrato(amount: number): void {
  modulation = amount;
  if (!vibrato && amount > 0) {
    const ctx = getAudioContext();
    const wave = ctx.createOscillator();
    const depth = ctx.createGain();
    wave.frequency.value = 5.5;
    depth.gain.value = 0;
    wave.connect(depth);
    wave.start();
    vibrato = { wave, depth };
    held.forEach((key) => shape(key, true));
  }
  vibrato?.depth.gain.setTargetAtTime(modulation * VIBRATO_CENTS, vibrato.depth.context.currentTime, 0.02);
}

function release(note: number, key: Held): void {
  key.released = true;
  if (held.get(note) === key) held.delete(note);
  if (key.started) realisticAudio.noteOff(key.name, key.octave, key.instrument, RELEASE_SECONDS);
}

async function press(note: number, velocity: number, channel: number): Promise<void> {
  const { settings, drumMode } = useMidiKeyboard.getState();
  if (drumMode) return;
  const before = held.get(note);
  if (before) release(note, before);
  const name = noteNameOf(note);
  const octave = Math.floor(note / 12) - 1;
  const gain = (velocity / 127) * settings.volume;
  if (channel === DRUM_CHANNEL || settings.currentInstrument === 'drums') {
    await realisticAudio.playNote(name, octave, 0.5, 'drums', gain);
    return;
  }
  const key: Held = { name, octave, instrument: settings.currentInstrument, started: false, keyUp: false, released: false };
  held.set(note, key);
  await realisticAudio.playNote(name, octave, HOLD_SECONDS, key.instrument, gain);
  key.started = true;
  // The first press waits for the instrument to load; the key may be up again by then.
  if (key.released) realisticAudio.noteOff(name, octave, key.instrument, RELEASE_SECONDS);
  else shape(key, true);
}

function lift(note: number): void {
  const key = held.get(note);
  if (!key) return;
  key.keyUp = true;
  if (!pedalDown) release(note, key);
}

function liftPedal(): void {
  pedalDown = false;
  for (const [note, key] of [...held]) if (key.keyUp) release(note, key);
}

const withNote = (notes: ReadonlySet<number>, note: number, on: boolean): ReadonlySet<number> => {
  const next = new Set(notes);
  if (on) next.add(note); else next.delete(note);
  return next;
};

function hear(event: MidiEvent): void {
  const { settings, activeNotes, activePads, pads, knobs } = useMidiKeyboard.getState();
  if (!onChosenChannel(event)) return;
  switch (event.type) {
    case 'note':
      if (event.channel === DRUM_CHANNEL) {
        useMidiKeyboard.setState({
          activePads: withNote(activePads, event.note, event.on),
          pads: pads.includes(event.note) ? pads : [...pads, event.note].slice(-16),
        });
      } else {
        useMidiKeyboard.setState({ activeNotes: withNote(activeNotes, event.note, event.on) });
      }
      if (event.on) {
        press(event.note, event.velocity, event.channel).catch((error) => console.error('MIDI note failed:', error));
      } else {
        lift(event.note);
      }
      return;
    case 'cc':
      useMidiKeyboard.setState({ lastKnob: { id: knobId(event), value: event.value }, knobs: { ...knobs, [event.cc]: event.value, [knobId(event)]: event.value } });
      if (isKnobMapped(event)) return; // it has a job already
      if (event.cc === 64 && settings.sustain) {
        if (event.value >= 64) pedalDown = true;
        else liftPedal();
      }
      if (event.cc === 1 && settings.modulation) setVibrato(event.value / 127);
      return;
    case 'bend':
      if (!settings.bend) return;
      bend = event.amount;
      held.forEach((key) => shape(key));
      return;
    case 'unplugged':
      quiet();
      return;
  }
}

function quiet(): void {
  for (const [note, key] of [...held]) release(note, key);
  pedalDown = false;
  bend = 0;
  useMidiKeyboard.setState({ activeNotes: new Set(), activePads: new Set() });
}

let players = 0;
let stop: (() => void) | null = null;

/** Turn the keyboard on. Any number of screens may ask; it still plays each key once. */
export function startMidiKeyboard(): () => void {
  if (players++ === 0) {
    stop = onMidi(hear);
    void connectMidiIfAllowed();
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--players === 0) { stop?.(); stop = null; quiet(); }
  };
}
