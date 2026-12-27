/**
 * The only place that listens to MIDI devices. A device takes one listener, so
 * when each feature set its own, the last one took the keyboard from the rest.
 * Everything else subscribes with onMidi().
 */
import { create } from 'zustand';

export type MidiEvent =
  | { type: 'note'; on: boolean; note: number; velocity: number; channel: number }
  | { type: 'cc'; cc: number; value: number; channel: number }
  /** -1 to 1. */
  | { type: 'bend'; amount: number; channel: number }
  | { type: 'pressure'; value: number; channel: number }
  /** A device went away: nothing it was holding will ever be released. */
  | { type: 'unplugged' };

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteNameOf = (note: number): string => NAMES[note % 12];
export const midiNoteName = (note: number): string => `${noteNameOf(note)}${Math.floor(note / 12) - 1}`;

export interface MidiDevice { id: string; name: string; manufacturer: string }

export const useMidiDevices = create<{
  supported: boolean;
  status: 'idle' | 'asking' | 'ready' | 'blocked';
  inputs: MidiDevice[];
  outputs: MidiDevice[];
  lastNote: number | null;
}>(() => ({ supported: canUseMidi(), status: 'idle', inputs: [], outputs: [], lastNote: null }));

export function canUseMidi(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';
}

const listeners = new Set<(event: MidiEvent) => void>();

export function onMidi(listener: (event: MidiEvent) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function sendMidiEvent(event: MidiEvent): void {
  if (event.type === 'note' && event.on) useMidiDevices.setState({ lastNote: event.note });
  for (const listener of [...listeners]) {
    try { listener(event); } catch (error) { console.error('A MIDI listener failed:', error); }
  }
}

/** Channels count from 0 here, so channel 10 (drums) is 9. */
export function readMidi(data: ArrayLike<number> | null | undefined): MidiEvent | null {
  if (!data || data.length < 2) return null;
  const channel = data[0] & 0x0f;
  const one = data[1] & 0x7f;
  const two = (data[2] ?? 0) & 0x7f;
  switch (data[0] & 0xf0) {
    case 0x90: return { type: 'note', on: two > 0, note: one, velocity: two, channel };
    case 0x80: return { type: 'note', on: false, note: one, velocity: 0, channel };
    case 0xa0: return { type: 'pressure', value: two / 127, channel };
    case 0xb0: return one < 120 ? { type: 'cc', cc: one, value: two, channel } : null; // 120+ are device commands
    case 0xd0: return { type: 'pressure', value: one / 127, channel };
    case 0xe0: return { type: 'bend', amount: ((two << 7) + one - 8192) / 8192, channel };
    default: return null;
  }
}

let access: Promise<MIDIAccess> | null = null;

function devices(ports: Iterable<MIDIPort>): MidiDevice[] {
  return [...ports]
    .filter((port) => port.state !== 'disconnected')
    .map((port) => ({ id: port.id, name: port.name || 'MIDI device', manufacturer: port.manufacturer || '' }));
}

function listen(midi: MIDIAccess): void {
  const had = useMidiDevices.getState().inputs;
  midi.inputs.forEach((input) => {
    input.onmidimessage = (message) => {
      const event = readMidi(message.data);
      if (event) sendMidiEvent(event);
    };
  });
  const inputs = devices(midi.inputs.values());
  useMidiDevices.setState({ status: 'ready', inputs, outputs: devices(midi.outputs.values()) });
  if (had.some((old) => !inputs.some((now) => now.id === old.id))) sendMidiEvent({ type: 'unplugged' });
}

/** Asks the browser for the devices, once. New ones are picked up as they are plugged in. */
export function connectMidi(): Promise<MIDIAccess> {
  if (!canUseMidi()) return Promise.reject(new Error('This browser cannot use MIDI.'));
  if (!access) {
    useMidiDevices.setState({ supported: true, status: 'asking' });
    access = navigator.requestMIDIAccess({ sysex: false }).then(
      (midi) => {
        midi.onstatechange = () => listen(midi);
        listen(midi);
        return midi;
      },
      (error) => {
        access = null; // so the button can ask again
        useMidiDevices.setState({ status: 'blocked' });
        throw error;
      },
    );
  }
  return access;
}

/** Connects by itself only where the user already said yes: opening a page must not ask. */
export async function connectMidiIfAllowed(): Promise<void> {
  if (!canUseMidi() || access) return;
  try {
    const permission = await navigator.permissions.query({ name: 'midi' as PermissionName });
    if (permission.state === 'granted') await connectMidi();
  } catch { /* the browser will not say: the Connect button still works */ }
}
