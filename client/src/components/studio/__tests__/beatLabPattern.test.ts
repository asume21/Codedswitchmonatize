// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/realisticAudio', () => ({ realisticAudio: {} })); // it opens the speakers when loaded
import {
  cellNotes, emptyStep, gridKeys, keyOf, packBeatLab, patternForMix, patternHits, toggleCell, unpackBeatLab, type BeatLabState, type DrumTrack,
} from '../beatLabPattern';
import { drumForNote } from '@/lib/editorInstrumentPlayer';
import { readDrumSound, tuneRate } from '@/organism/performance/noteSound';

const row = (id: string, on: number[], extra: Partial<DrumTrack> = {}): DrumTrack => ({
  id, name: id, color: 'c', volume: 80, pan: 0, muted: false, solo: false,
  pattern: Array.from({ length: 16 }, (_, i) => ({ ...emptyStep(), active: on.includes(i) })), ...extra,
});
const feel = { bpm: 90, swing: 0, groove: 0 };
const url = (id: string) => `/assets/drums/cymatics/${id}.wav`;
const blank = (kit: string) => (kit === '808' ? [row('kick', []), row('snare', [])] : null);

describe('a Beat Lab pattern', () => {
  it('swing delays the off steps only, so the tempo never moves', () => {
    const rows = [row('hihat', [0, 1, 2, 3])];
    const at = [0, 1, 2, 3].map((s) => s + patternHits(rows, s, { ...feel, swing: 100 })[0].at);
    expect(at).toEqual([0, 1.33, 2, 3.33]);
  });

  it('plays rolls and flams, and obeys mute, solo and probability', () => {
    const r = row('snare', [4]);
    r.pattern[4] = { ...r.pattern[4], roll: 4 };
    expect(patternHits([r], 4, feel).map((h) => h.at)).toEqual([0, 0.25, 0.5, 0.75]);
    r.pattern[4] = { ...r.pattern[4], roll: 0, flam: true };
    expect(patternHits([r], 4, feel)).toHaveLength(2);
    expect(patternHits([{ ...r, muted: true }], 4, feel)).toHaveLength(0);
    expect(patternHits([r, row('kick', [4], { solo: true })], 4, feel).map((h) => h.row.id)).toEqual(['kick']);
    r.pattern[4] = { ...r.pattern[4], probability: 0 };
    expect(patternHits([r], 4, feel, () => 0)).toHaveLength(0);
  });

  it('reaches MIX with each hit in its place, on its own key, with its own recording', () => {
    const { notes, kit } = patternForMix([row('kick', [0, 8]), row('clap', [4]), row('hihat', [6])], 16, feel, 50, url);
    expect(notes.map((n) => [keyOf(n), n.step])).toEqual([[36, 0], [39, 4], [42, 6], [36, 8]]);
    expect(notes.map((n) => drumForNote(n.note, n.octave))).toEqual(['kick', 'snare', 'hihat', 'kick']);
    expect(readDrumSound(kit.keys!['39'])).toEqual({ url: url('clap'), rate: 1, gain: 0.4 });
  });

  it('takes each step\'s pitch and each row\'s pan along', () => {
    const r = row('snare', [4, 12], { pan: -25 });
    r.pattern[12] = { ...r.pattern[12], pitch: 12 };
    const { notes, kit } = patternForMix([r], 16, feel, 100, url);
    expect(notes.map((n) => n.tune)).toEqual([undefined, 12]);
    expect(readDrumSound(kit.keys!['38'])!.pan).toBe(-0.5);
    expect([tuneRate(12), tuneRate(-12), tuneRate(undefined), tuneRate(500), tuneRate('12')]).toEqual([2, 0.5, 1, 1, 1]);
    expect(readDrumSound({ url: url('kick'), rate: 1, pan: 40 })!.pan).toBeUndefined();
  });

  it('a project file cannot point a drum key at another site', () => {
    expect(readDrumSound({ url: 'https://evil.example/x.wav', rate: 1, gain: 1 })).toBeUndefined();
    expect(readDrumSound({ url: url('kick'), rate: 1, gain: 99 })?.gain).toBeUndefined();
  });
});

describe('a MIX drum track as boxes', () => {
  const notes = [
    { id: 'a', note: 'C', octave: 2, step: 0 }, { id: 'b', note: 'F#', octave: 2, step: 3.33 },
    { id: 'c', note: 'F#', octave: 2, step: 3.66 }, { id: 'd', note: 'D', octave: 2, step: 3.95 },
  ];
  it('puts swung, rolled and slightly early hits in the right box', () => {
    expect(cellNotes(notes, 42, 3).map((n) => n.id)).toEqual(['b', 'c']);
    expect(cellNotes(notes, 38, 4).map((n) => n.id)).toEqual(['d']);
    expect(gridKeys([...notes, { note: 'C#', octave: 3 }])).toEqual([36, 38, 42, 46, 49]);
  });
  it('changes only the box you press', () => {
    expect(toggleCell(notes, 42, 3)).toEqual([notes[0], notes[3]]);
    const added = toggleCell(notes, 36, 8);
    expect(added.slice(0, 4)).toEqual(notes);
    expect(added[4]).toMatchObject({ note: 'C', octave: 2, step: 8, velocity: 100 });
  });
});

describe('Beat Lab after a refresh', () => {
  const state: BeatLabState = {
    kit: '808', length: 16, rows: [row('kick', [0, 10], { volume: 55, pan: -20 }), row('snare', [4], { muted: true })], other: null,
    variation: 'A', bpm: 141, projectBpm: 90, swing: 40, groove: 10, humanize: 5, masterVol: 70, genre: 'Trap',
  };
  it('is exactly as it was left', () => {
    const back = unpackBeatLab(packBeatLab(state), blank)!;
    expect(back).toEqual(state);
  });
  it('ignores damaged or hostile storage', () => {
    for (const bad of [null, '', '{', '[]', '{"v":1}', '{"v":1,"kit":"__proto__"}', '{"v":1,"kit":"constructor"}']) expect(unpackBeatLab(bad, blank)).toBeNull();
    const odd = unpackBeatLab(JSON.stringify({
      v: 1, kit: '808', length: 1e9, bpm: 'x', swing: 9999, masterVol: null,
      rows: [{ id: 'kick', color: 'evil', name: '<img onerror=1>', volume: 1e9, steps: [[99], 'x', [-1], ['__proto__', 1], [2, 1e9, 1e9, 9, 1e9, 1e9]] }],
    }), blank)!;
    expect(odd).toMatchObject({ length: 16, bpm: 90, swing: 100, masterVol: 80 });
    expect(odd.rows[0]).toMatchObject({ name: 'kick', color: 'c', volume: 100 });
    expect(odd.rows[0].pattern[2]).toEqual({ active: true, velocity: 127, probability: 100, flam: false, roll: 4, pitch: 12 });
    expect(odd.rows[0].pattern.filter((s) => s.active)).toHaveLength(1);
  });
});
