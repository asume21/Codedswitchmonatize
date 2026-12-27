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

const MAPPING_KEY = 'midi-custom-mappings';

/** Only targets we have and knobs that exist; one job per knob. */
export function readMapping(saved: unknown): Mapping {
  const mapping: Mapping = {};
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return mapping;
  const taken = new Set<number>();
  for (const { id } of MIDI_TARGETS) {
    const cc = (saved as Record<string, unknown>)[id];
    if (typeof cc !== 'number' || !Number.isInteger(cc) || cc < 0 || cc > 119 || taken.has(cc)) continue;
    taken.add(cc);
    mapping[id] = cc;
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

/** The next knob that moves gets this job. Null stops waiting. */
export const learnKnob = (learning: MidiTargetId | null): void => useMidiLearn.setState({ learning });

export function forgetKnob(id: MidiTargetId): void {
  const mapping = { ...useMidiLearn.getState().mapping };
  delete mapping[id];
  save(mapping);
}

export const isKnobMapped = (cc: number): boolean => Object.values(useMidiLearn.getState().mapping).includes(cc);

/** What this knob should move and how far (0 to 1), learning it first when asked to. */
export function readKnob(event: MidiEvent): { target: MidiTargetId; value: number } | null {
  if (event.type !== 'cc') return null;
  const { learning, mapping } = useMidiLearn.getState();
  if (learning) {
    const rest = Object.fromEntries(Object.entries(mapping).filter(([, cc]) => cc !== event.cc)) as Mapping;
    save({ ...rest, [learning]: event.cc });
    learnKnob(null);
    return null; // so the knob's position while learning does not jump the sound
  }
  const target = MIDI_TARGETS.find(({ id }) => mapping[id] === event.cc)?.id;
  return target ? { target, value: event.value / 127 } : null;
}
