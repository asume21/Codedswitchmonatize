// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const audio = vi.hoisted(() => ({ playNote: vi.fn(), noteOff: vi.fn(), heldSources: vi.fn(() => [] as any[]) }));
vi.mock('@/lib/realisticAudio', () => ({ realisticAudio: audio }));
vi.mock('@/lib/audioContext', () => ({ getAudioContext: () => ({}) }));

const input: any = { id: 'donner', name: 'Donner', state: 'connected', onmidimessage: null };
const midi: any = { inputs: new Map([['donner', input]]), outputs: new Map(), onstatechange: null };
const request = vi.fn(async () => midi);
vi.stubGlobal('navigator', Object.assign(navigator, { requestMIDIAccess: request, permissions: { query: async () => ({ state: 'granted' }) } }));

const { connectMidi, onMidi, readMidi, useMidiDevices } = await import('../midiInput');
const { changeMidiSettings, setMidiDrumMode, startMidiKeyboard, useMidiKeyboard } = await import('../midiKeyboard');
const { learnKnob, readKnob, readMapping, forgetKnob, useMidiLearn } = await import('../midiLearn');
const { useMIDI } = await import('@/hooks/use-midi');
const { MidiInputSource } = await import('@/organism/input/MidiInputSource');

const send = (...data: number[]) => input.onmidimessage({ data });
const settle = () => new Promise((r) => setTimeout(r));
let stop = () => {};

beforeEach(async () => {
  stop();
  vi.clearAllMocks();
  audio.playNote.mockResolvedValue(undefined);
  midi.inputs.set('donner', input);
  await connectMidi();
  midi.onstatechange();
  changeMidiSettings({ sustain: true, bend: true, channel: 0, volume: 1, currentInstrument: 'piano' });
  setMidiDrumMode(false);
  useMidiKeyboard.setState({ activeNotes: new Set(), pads: [], activePads: new Set() });
  stop = startMidiKeyboard();
});

describe('one keyboard, many listeners', () => {
  it('nobody takes it from anybody', async () => {
    const heard = [vi.fn(), vi.fn()];
    const offs = heard.map((fn) => onMidi(fn));
    const band = new MidiInputSource();
    await band.start();
    band.stop(); // this used to unplug every other listener
    send(0x90, 60, 100);
    heard.forEach((fn) => expect(fn).toHaveBeenCalledOnce());
    expect(request.mock.calls.length).toBeLessThanOrEqual(1);
    offs.forEach((off) => off());
  });
  it('every screen hears both of two pads hit at once', () => {
    const notes = [vi.fn(), vi.fn()];
    const hooks = notes.map((onNoteOn) => renderHook(() => useMIDI({ onNoteOn })));
    send(0x99, 36, 100); send(0x99, 38, 100);
    notes.forEach((fn) => expect(fn.mock.calls.map(([n]) => n)).toEqual([36, 38]));
    expect(audio.playNote).toHaveBeenCalledTimes(2); // two pads, two sounds, however many screens
    hooks.forEach((h) => h.unmount());
  });
  it('knows when it is unplugged, and lets go of what it held', async () => {
    send(0x90, 60, 100); await settle();
    midi.inputs.delete('donner'); midi.onstatechange();
    expect(useMidiDevices.getState().inputs).toEqual([]);
    expect(audio.noteOff).toHaveBeenCalledOnce();
    expect(useMidiKeyboard.getState().activeNotes.size).toBe(0);
  });
  it('ignores what is not a message', () => {
    for (const junk of [null, [], [0x90], [0xf8, 0], [0xb0, 123, 0]]) expect(readMidi(junk as any)).toBeNull();
    expect(readMidi([0xe0, 0, 64])).toEqual({ type: 'bend', amount: 0, channel: 0 });
  });
});

describe('playing', () => {
  it('holds a key until it comes up, one sound each', async () => {
    send(0x90, 61, 127); await settle();
    expect(audio.playNote.mock.calls).toEqual([['C#', 4, 30, 'piano', 1]]);
    expect(audio.noteOff).not.toHaveBeenCalled();
    send(0x90, 61, 0);
    expect(audio.noteOff).toHaveBeenCalledOnce();
  });
  it('lets go of a key that came up while its sound was loading', async () => {
    let loaded = () => {};
    audio.playNote.mockReturnValue(new Promise<void>((r) => { loaded = r; }));
    send(0x90, 60, 100); send(0x80, 60, 0);
    expect(audio.noteOff).not.toHaveBeenCalled();
    loaded(); await settle();
    expect(audio.noteOff).toHaveBeenCalledOnce();
  });
  it('the pedal holds what the fingers let go', async () => {
    send(0xb0, 64, 127); send(0x90, 60, 100); await settle(); send(0x80, 60, 0);
    expect(audio.noteOff).not.toHaveBeenCalled();
    send(0xb0, 64, 0);
    expect(audio.noteOff).toHaveBeenCalledOnce();
  });
  it('the pitch wheel bends what is sounding', async () => {
    const detune = { setTargetAtTime: vi.fn() };
    audio.heldSources.mockReturnValue([{ detune, context: { currentTime: 0 } }]);
    send(0x90, 60, 100); await settle(); send(0xe0, 0, 0);
    expect(detune.setTargetAtTime.mock.lastCall![0]).toBe(-200);
    send(0xe0, 0, 64); send(0x80, 60, 0);
  });
  it('listens on the chosen channel only, and leaves drums to the Beat Lab', async () => {
    changeMidiSettings({ channel: 3 });
    send(0x90, 60, 100); send(0x92, 62, 100); await settle();
    expect(audio.playNote).toHaveBeenCalledOnce();
    changeMidiSettings({ channel: 0 }); setMidiDrumMode(true);
    send(0x90, 65, 100);
    expect(audio.playNote).toHaveBeenCalledOnce();
  });
});

describe('knobs', () => {
  const turn = (cc: number, value: number, channel = 0) => readKnob({ type: 'cc', cc, value, channel });
  beforeEach(() => useMidiLearn.setState({ mapping: {}, learning: null }));
  it('learns a knob, moves the target, and gives each knob one job', () => {
    learnKnob('band-drum');
    expect(turn(20, 64)).toBeNull();
    expect(turn(20, 127)).toEqual({ target: 'band-drum', value: 1 });
    learnKnob('reverb'); turn(20, 5);
    expect(useMidiLearn.getState().mapping).toEqual({ reverb: 148 }); // knob 20 on channel 1
    expect(localStorage.getItem('midi-custom-mappings')).toBe('{"reverb":148}');
    forgetKnob('reverb');
    expect(turn(20, 9)).toBeNull();
  });
  it('a knob that only wobbles is not the one you meant', () => {
    learnKnob('band-drum'); turn(30, 60); turn(30, 64);
    learnKnob('band-bass');
    turn(30, 65); turn(30, 64); // the knob just let go of, still settling
    expect(useMidiLearn.getState().learning).toBe('band-bass');
    turn(31, 10);
    expect(turn(30, 127)).toEqual({ target: 'band-drum', value: 1 });
    expect(turn(31, 127)).toEqual({ target: 'band-bass', value: 1 });
    learnKnob('reverb'); turn(30, 90); // really turned: it changes jobs
    expect(turn(30, 127)).toEqual({ target: 'reverb', value: 1 });
  });
  it('tells apart knobs that share a number on different channels', () => {
    learnKnob('band-drum'); turn(7, 10, 0);
    learnKnob('band-bass'); turn(7, 10, 1);
    expect(turn(7, 127, 0)).toEqual({ target: 'band-drum', value: 1 });
    expect(turn(7, 127, 1)).toEqual({ target: 'band-bass', value: 1 });
  });
  it('a knob saved before channels counted still works, on any channel', () => {
    useMidiLearn.setState({ mapping: readMapping({ swing: 20 }) });
    expect(turn(20, 127, 4)).toEqual({ target: 'swing', value: 1 });
  });
  it('trusts nothing it finds saved', () => {
    expect(readMapping([{ cc: 7, parameter: 'volume' }])).toEqual({}); // the old format
    expect(readMapping({ __proto__: 1, constructor: 5, density: '7', swing: 5000, reverb: 1.5, 'mix-1': 7, 'mix-2': 7 })).toEqual({ 'mix-1': 7 });
  });
});
