import { DEFAULT_customKeys } from '@/components/studio/types/pianoRollTypes';

export interface Pitch { note: string; octave: number }

/** Spelled the way the piano roll's rows are, so every chord finds its row. */
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const DEGREES = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
/** What a major key has of its own; any other numeral is borrowed from its minor. */
const IN_MAJOR = new Set(['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°']);

function pitchClass(name: string): number {
  const accidental = [...name.slice(1)].reduce((n, c) => n + (c === '#' ? 1 : c === 'b' ? -1 : 0), 0);
  return (LETTERS[name[0]] + accidental + 12) % 12;
}

/**
 * The notes of a numeral ("vi", "VII", "iio") in one of the piano roll's keys,
 * low to high. Worked out rather than looked up, so no chord is missing in any
 * key. Empty only when the key or the numeral isn't one.
 */
export function chordPitches(key: string, symbol: string, inversion = 0): Pitch[] {
  const keyData = DEFAULT_customKeys[key];
  const degree = DEGREES.indexOf(symbol.replace(/[°o]$/, '').toUpperCase());
  if (!keyData || degree < 0) return [];
  const minorKey = keyData.name.endsWith('Minor');
  const scale = !minorKey && IN_MAJOR.has(symbol) ? MAJOR : MINOR;
  const at = (i: number) => scale[i % 7] + 12 * Math.floor(i / 7);

  const root = pitchClass(keyData.notes[0]) + at(degree);
  // Around middle C, whichever key it is.
  const base = 48 + (root % 12) + (root % 12 < 7 ? 12 : 0);
  const midi = [0, 2, 4].map((third) => base + at(degree + third) - at(degree));
  for (let i = 0; i < inversion; i++) midi.push(midi.shift()! + 12);
  return midi.map((m) => ({ note: NAMES[m % 12], octave: Math.floor(m / 12) - 1 }));
}

/** First step of the first bar with nothing in it, from the playhead's bar on. */
export function nextEmptyBar(
  notes: ReadonlyArray<{ step: number; length: number }>,
  playheadStep: number,
  patternSteps: number,
  barSteps = 16,
): number | null {
  for (let bar = Math.floor(playheadStep / barSteps) * barSteps; bar + barSteps <= patternSteps; bar += barSteps) {
    if (!notes.some((n) => n.step < bar + barSteps && n.step + n.length > bar)) return bar;
  }
  return null;
}
