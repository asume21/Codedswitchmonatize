/** Which knob moves what. The knobs belong to the device, so this is not per account. */
import { create } from 'zustand';
import type { MidiEvent } from './midiInput';

export const MIDI_TARGETS = [
  { id: 'band-drum', group: 'The band', label: 'Drums' },
  { id: 'band-bass', group: 'The band', label: 'Bass' },
  { id: 'band-chord', group: 'The band', label: 'Chords' },
  { id: 'band-melody', group: 'The band', label: 'Melody' },
  { id: 'band-texture', group: 'The band', label: 'Texture' },
  { id: 'band-master', group: 'The band', label: 'Band master' },
  { id: 'density', group: 'The band', label: 'Density' },
  { id: 'swing', group: 'The band', label: 'Swing' },
  { id: 'reverb', group: 'The band', label: 'Reverb' },
  { id: 'delay', group: 'The band', label: 'Delay' },
  { id: 'filter', group: 'The band', label: 'Filter' },
  { id: 'mix-master', group: 'MIX', label: 'Master' },
  { id: 'mix-1', group: 'MIX', label: 'Track 1' },
  { id: 'mix-2', group: 'MIX', label: 'Track 2' },
  { id: 'mix-3', group: 'MIX', label: 'Track 3' },
  { id: 'mix-4', group: 'MIX', label: 'Track 4' },
] as const;
export type MidiTargetId = (typeof MIDI_TARGETS)[number]['id'];
type Mapping = Partial<Record<MidiTargetId, number>>;
type KnobEvent = Extract<MidiEvent, { type: 'cc' }>;

/** A knob is its number AND its channel: some keyboards give every knob one number
 *  and a channel each. Below 128 is a knob saved before that counted: any channel. */
export const knobId = ({ cc, channel }: Pick<KnobEvent, 'cc' | 'channel'>): number => (channel + 1) * 128 + cc;
const isKnob = (id: number | undefined, event: KnobEvent): boolean => id === knobId(event) || id === event.cc;
export const knobName = (id: number): string => (id < 256 ? `Knob ${id % 128}` : `Knob ${id % 128}, channel ${Math.floor(id / 128)}`);

const MAPPING_KEY = 'midi-custom-mappings';

/** Only targets we have and knobs that exist; one job per knob. */
export function readMapping(saved: unknown): Mapping {
  const mapping: Mapping = {};
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return mapping;
  const taken = new Set<number>();
  for (const { id } of MIDI_TARGETS) {
    const knob = (saved as Record<string, unknown>)[id];
    if (typeof knob !== 'number' || !Number.isInteger(knob) || knob < 0 || knob >= 17 * 128 || knob % 128 > 119 || taken.has(knob)) continue;
    taken.add(knob);
    mapping[id] = knob;
  }
  return mapping;
}

function load(): Mapping {
  try { return readMapping(JSON.parse(localStorage.getItem(MAPPING_KEY) || 'null')); } catch { return {}; }
}

export const useMidiLearn = create<{ mapping: Mapping; learning: MidiTargetId | null }>(() => ({ mapping: load(), learning: null }));

function save(mapping: Mapping): void {
  useMidiLearn.setState({ mapping });
  try { localStorage.setItem(MAPPING_KEY, JSON.stringify(mapping)); } catch { /* storage full */ }
}

/** Where each knob was last, and where they all were when Learn was pressed. */
const lastValue = new Map<number, number>();
let atRest = new Map<number, number>();
/** A knob at rest can wobble a step or two by itself. Out of 127. */
const REAL_TURN = 4;

/** The next knob that is really turned gets this job. Null stops waiting. */
export function learnKnob(learning: MidiTargetId | null): void {
  atRest = new Map(lastValue);
  useMidiLearn.setState({ learning });
}

export function forgetKnob(id: MidiTargetId): void {
  const mapping = { ...useMidiLearn.getState().mapping };
  delete mapping[id];
  save(mapping);
}

export const isKnobMapped = (event: KnobEvent): boolean => Object.values(useMidiLearn.getState().mapping).some((id) => isKnob(id, event));

/** What this knob should move and how far (0 to 1), learning it first when asked to. */
export function readKnob(event: MidiEvent): { target: MidiTargetId; value: number } | null {
  if (event.type !== 'cc') return null;
  const { learning, mapping } = useMidiLearn.getState();
  const knob = knobId(event);
  lastValue.set(knob, event.value);
  if (learning) {
    const before = atRest.get(knob);
    if (before !== undefined && Math.abs(event.value - before) < REAL_TURN) return null;
    const rest = Object.fromEntries(Object.entries(mapping).filter(([, id]) => !isKnob(id, event))) as Mapping;
    save({ ...rest, [learning]: knob });
    learnKnob(null);
    return null; // so the knob's position while learning does not jump the sound
  }
  const target = MIDI_TARGETS.find(({ id }) => isKnob(mapping[id], event))?.id;
  return target ? { target, value: event.value / 127 } : null;
}
