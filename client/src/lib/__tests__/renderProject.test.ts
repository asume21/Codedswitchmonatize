// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { StudioTrack } from '@/hooks/useTracks';
import { gainToPeak, planProject } from '../renderProject';
import { clipsOf, deleteClip, splitClip } from '../trackClips';

const note = (step: number, length = 1, velocity = 100) => ({ id: `n${step}`, note: 'C', octave: 2, step, length, velocity });
const notes = (id: string, steps: number[], more = {}) =>
  ({ id, name: id, kind: 'midi', instrument: 'piano', volume: 0.8, notes: steps.map((s) => note(s)), ...more }) as unknown as StudioTrack;
const audio = (id: string, bars: number, more = {}) =>
  ({ id, name: id, kind: 'audio', instrument: 'audio', volume: 0.5, notes: [], audioUrl: `/${id}.wav`, lengthBars: bars, ...more }) as unknown as StudioTrack;

describe('what goes in the exported song', () => {
  it('has the instruments, not just the audio, at the time and level MIX plays them', () => {
    const plan = planProject([notes('bass', [0, 4.5], { notes: [note(0), note(4.5, 2, 50)] }), audio('voice', 4)], 120, 64);
    expect(plan.trackIds).toEqual(['bass', 'voice']);
    expect(plan.notes[1]).toMatchObject({ startSec: 4.5 * 0.125, durationSec: 0.25, level: 0.4 });
    expect(plan.clips[0].clip).toMatchObject({ startBeat: 0, endBeat: 16, gain: 0.5 });
  });

  it('repeats a short beat under a longer vocal, and plays it once on its own', () => {
    const beat = notes('drums', [0, 8]);
    expect(planProject([beat], 120, 64).notes).toHaveLength(2);
    const long = planProject([beat, audio('voice', 12)], 120, 64);
    expect(long.notes.map((n) => n.startSec)).toEqual([0, 1, 8, 9, 16, 17]);
  });

  it('does not start the beat over for a take that ends a hair late', () => {
    const plan = planProject([notes('drums', [0]), audio('voice', 1, { data: { lengthUnknown: true } })], 120, 64, { '/voice.wav': 8.3 });
    expect(plan.notes).toHaveLength(1);
    expect(plan.durationSec).toBeCloseTo(8.3 + 2);
  });

  it('leaves out muted tracks, and a muted recording does not stretch the song', () => {
    const plan = planProject([notes('drums', [0]), notes('old', [0], { muted: true }), audio('beat', 32, { muted: true })], 120, 64);
    expect(plan.trackIds).toEqual(['drums']);
    expect(plan.notes).toHaveLength(1);
  });

  it('is empty when nothing sounds', () => {
    expect(planProject([notes('blank', [])], 120, 64).trackIds).toEqual([]);
  });

  it('stays finite for a clip dragged absurdly far right', () => {
    const plan = planProject([notes('drums', [0]), audio('stray', 4, { startBar: 1e9 })], 120, 64);
    expect(plan.notes.length).toBeLessThan(1000);
  });

  it('turns a mix that is too loud down instead of clipping it', () => {
    const loud = { numberOfChannels: 1, getChannelData: () => new Float32Array([0.2, -1.9]) } as unknown as AudioBuffer;
    expect(gainToPeak(loud)).toBeCloseTo(0.5);
  });
});

describe('cuts and solo reach the exported song', () => {
  it('leaves out a piece that was cut away, and keeps the rest in time', () => {
    const voice = audio('voice', 4);
    const cut = { ...voice, ...splitClip(voice, clipsOf(voice)[0].id, 6) } as StudioTrack;
    const kept = { ...cut, ...deleteClip(cut, clipsOf(cut)[0].id) } as StudioTrack;
    const plan = planProject([kept], 120, 64);
    expect(plan.clips.map(({ clip }) => [clip.startBeat, clip.endBeat, clip.offsetBeat])).toEqual([[6, 16, 6]]);
  });

  it('one soloed track silences every other, notes and audio alike', () => {
    const tracks = [notes('drums', [0]), notes('bass', [0], { solo: true }), audio('voice', 4)];
    expect(planProject(tracks, 120, 64).trackIds).toEqual(['bass']);
  });
});
