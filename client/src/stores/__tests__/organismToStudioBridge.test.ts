// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { bridgeOrganismToStore } from '../organismToStudioBridge';
import { useProjectInbox } from '@/lib/projectInbox';
import { toGeneratorEvents } from '@/organism/session/performanceEvents';
import type { PerfNote } from '@/organism/performance/performanceStream';

const at = (bpm: number) => ({ stepAt: (t: number) => (t * bpm) / 15, bpm, heardSec: 0, nowMs: 0 });
const play = (role: PerfNote['role'], step: number, extra: Partial<PerfNote> = {}, bpm = 120) =>
  toGeneratorEvents({ role, time: (step * 15) / bpm, dur: 15 / bpm, midi: 60, vel: 0.8, ...extra }, at(bpm));
/** Kick on every beat of these bars. */
const kicks = (from: number, to: number, bpm = 120) =>
  Array.from({ length: (to - from) * 4 }, (_, i) => play('drum', from * 16 + i * 4, { midi: null, drum: 'kick' }, bpm)).flat();

beforeEach(() => useProjectInbox.setState({ items: [] }));

describe('sending an Organism beat to MIX', () => {
  it('keeps every part on one timeline, with its feel', () => {
    const snap = bridgeOrganismToStore([...kicks(0, 5), ...play('melody', 18.37)])!;
    expect(snap.tracks.drum[0].step).toBe(0);
    expect(snap.tracks.melody[0].step).toBeCloseTo(18.37, 2);
  });

  it('sends the whole beat, however long, in phrases that loop', () => {
    const snap = bridgeOrganismToStore(kicks(0, 71))!;
    expect(snap.bars).toBe(68);
    expect(snap.tracks.drum).toHaveLength(68 * 4);
  });

  it('keeps the last chord of a beat that was ended, for as long as it rings', () => {
    const snap = bridgeOrganismToStore([...kicks(0, 6), ...play('chord', 96, { dur: 4 }), ...play('melody', 96, { dur: 4.8 })], { rangOut: true })!;
    expect(snap.bars).toBe(8);
    expect(snap.tracks.chord[0]).toMatchObject({ step: 96, length: 32 });
    expect(snap).not.toHaveProperty('rangOut');
  });

  it('an early downbeat belongs to the bar it leads into', () => {
    const snap = bridgeOrganismToStore([...play('bass', 31.9), ...kicks(2, 7)])!;
    expect(snap.bars).toBe(4);
    expect(snap.tracks.bass[0].step).toBe(0);
  });

  it('after a tempo jump, sends the beat you ended on; a nudge is not a jump', () => {
    const jumped = bridgeOrganismToStore([...kicks(0, 8, 90), ...kicks(8, 17, 144)])!;
    expect([jumped.bpm, jumped.bars]).toEqual([144, 8]);
    expect(bridgeOrganismToStore([...kicks(0, 8, 90), ...kicks(8, 17, 93)])!.bars).toBe(16);
  });

  it('keeps drum voices, pad chords and instruments', () => {
    const snap = bridgeOrganismToStore([
      ...play('drum', 0, { midi: null, drum: 'hat', open: true, voice: 'bundled:x' }),
      ...play('texture', 0, { midi: null, pitches: [60, 64, 67], voice: 'SK_Organ01' }),
    ])!;
    expect(snap.tracks.drum[0]).toMatchObject({ note: 'A#', octave: 2, drumType: 'hihat' });
    expect(snap.tracks.texture.map((n) => n.note)).toEqual(['C', 'E', 'G']);
    expect(snap.instruments).toEqual({ drum: 'bundled:x', texture: 'SK_Organ01' });
  });

  it('carries the drums the band picked and how its 808 slides', () => {
    const tight = { url: '/assets/drums/tight.wav', rate: 1.05 };
    const kick = (step: number, sound?: PerfNote['sound']) => play('drum', step, { midi: null, drum: 'kick', sound });
    const snap = bridgeOrganismToStore([
      ...kick(0, { url: '/assets/drums/early.wav', rate: 1 }), ...kick(4, tight), ...kick(8, tight), ...kick(12),
      ...play('bass', 0), ...play('bass', 4, { slide: { sec: 0.12 } }),
    ])!;
    expect(snap.kit).toEqual({ kick: tight });
    expect(snap.tracks.bass.map((n) => n.slide)).toEqual([undefined, { sec: 0.12 }]);
  });

  it('sends nothing when nothing was played', () => {
    expect(bridgeOrganismToStore([])).toBeNull();
    expect(useProjectInbox.getState().items).toHaveLength(0);
  });
});

describe('the sections of the song', () => {
  const inSection = (name: string, from: number, to: number) =>
    kicks(from, to).map((e) => ({ ...e, section: { name, startStep: from * 16 } }));

  it('start where the song had them, counted from the first bar sent', () => {
    const song = [...inSection('verse', 8, 24), ...inSection('drop', 24, 33)];
    expect(bridgeOrganismToStore(song)!.sections).toEqual([{ name: 'verse', startBar: 0 }, { name: 'drop', startBar: 16 }]);
    const take = bridgeOrganismToStore(song, {}, { startStep: 20 * 16, endStep: 30 * 16 })!;
    expect(take.sections).toEqual([{ name: 'verse', startBar: 0 }, { name: 'drop', startBar: 4 }]);
  });

  it('the first hit of a section goes with it, even when it was played a hair early', () => {
    const early = { ...play('bass', 127.9)[0], section: { name: 'drop', startStep: 128 } };
    const midBar = { ...play('bass', 79.9)[0], section: { name: 'verse', startStep: 0 } };
    const snap = bridgeOrganismToStore([...inSection('verse', 0, 8), midBar, early, ...inSection('drop', 8, 13)])!;
    expect(snap.tracks.bass.map((n) => n.step)).toEqual([79.9, 128]);
  });

  it('the last chord is its own ending, and no section begins under it', () => {
    const last = kicks(8, 9).slice(0, 1).map((e) => ({ ...e, section: { name: 'drop', startStep: 128 } }));
    expect(bridgeOrganismToStore([...inSection('verse', 0, 8), ...last], { rangOut: true })!.sections)
      .toEqual([{ name: 'verse', startBar: 0 }, { name: 'ending', startBar: 8 }]);
  });

  it('a form swapped mid-song counts from where it was heard', () => {
    const swapped = kicks(6, 13).map((e) => ({ ...e, section: { name: 'drop', startStep: 32 } }));
    expect(bridgeOrganismToStore([...inSection('verse', 0, 6), ...swapped])!.sections)
      .toEqual([{ name: 'verse', startBar: 0 }, { name: 'drop', startBar: 6 }]);
  });

  it('there are none with Song Mode off', () => {
    expect(bridgeOrganismToStore(kicks(0, 5))).not.toHaveProperty('sections');
  });
});

describe('sending a take', () => {
  it('covers every bar the recording touches, and says where bar 1 was', () => {
    const snap = bridgeOrganismToStore(kicks(0, 20), {}, { startStep: 70, endStep: 170 })!;
    expect([snap.originStep, snap.bars]).toEqual([64, 7]);
    expect(snap.tracks.drum[0].step).toBe(0);
  });

  it('sends no parts when the tempo changed under the voice', () => {
    expect(bridgeOrganismToStore([...kicks(0, 8, 90), ...kicks(8, 16, 144)], {}, { startStep: 60, endStep: 200 })).toBeNull();
  });
});
