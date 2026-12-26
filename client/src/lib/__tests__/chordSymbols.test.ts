import { describe, expect, it } from 'vitest';
import { DEFAULT_customKeys } from '@/components/studio/types/pianoRollTypes';
import { chordPitches, nextEmptyBar } from '../chordSymbols';

const names = (key: string, symbol: string, inversion?: number) =>
  chordPitches(key, symbol, inversion).map((p) => `${p.note}${p.octave}`);

describe('chordPitches', () => {
  it('has every progression chord in every key, on rows the grid has', () => {
    const symbols = ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°', 'VII', 'i', 'iio', 'III', 'iv', 'v', 'VI'];
    for (const key of Object.keys(DEFAULT_customKeys)) {
      for (const symbol of symbols) {
        const chord = chordPitches(key, symbol);
        expect(chord, `${symbol} in ${key}`).toHaveLength(3);
        for (const p of chord) expect(p.note).toMatch(/^[A-G]#?$/);
      }
    }
  });

  it('spells the right chords', () => {
    expect(names('C', 'I')).toEqual(['C4', 'E4', 'G4']);
    expect(names('C', 'vi')).toEqual(['A3', 'C4', 'E4']);
    expect(names('C', 'VII')).toEqual(['A#3', 'D4', 'F4']);
    expect(names('Am', 'i')).toEqual(['A3', 'C4', 'E4']);
    expect(names('F#', 'I')).toEqual(['F#4', 'A#4', 'C#5']);
  });

  it('the Minor progression borrows from the parallel minor in a major key', () => {
    expect(['i', 'III', 'VII'].map((s) => names('C', s).map((n) => n.slice(0, -1)).join('-')))
      .toEqual(['C-D#-G', 'D#-G-A#', 'A#-D-F']);
  });

  it('inversions move the lowest note up an octave', () => {
    expect(names('C', 'I', 1)).toEqual(['E4', 'G4', 'C5']);
    expect(names('C', 'I', 2)).toEqual(['G4', 'C5', 'E5']);
  });

  it('is empty for something that is not a chord or a key', () => {
    expect(chordPitches('C', 'Z')).toEqual([]);
    expect(chordPitches('H', 'I')).toEqual([]);
  });
});

describe('nextEmptyBar', () => {
  it('starts at the playhead, skips bars in use, and stops at the end', () => {
    expect(nextEmptyBar([], 20, 64)).toBe(16);
    expect(nextEmptyBar([{ step: 0, length: 17 }], 0, 64)).toBe(32);
    expect(nextEmptyBar([{ step: 0, length: 64 }], 0, 64)).toBeNull();
  });
});
