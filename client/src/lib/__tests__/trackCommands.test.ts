import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudioTrack } from '@/hooks/useTracks';

const h = vi.hoisted(() => ({ buffers: new Map<string, unknown>(), uploads: 0, renderPlan: vi.fn() }));
vi.mock('../arrangementScheduler', () => ({
  arrangementScheduler: {
    loadAudioBuffer: async (url: string) => h.buffers.get(url) ?? null,
    setAudioBuffer: (url: string, buffer: unknown) => void h.buffers.set(url, buffer),
  },
}));
vi.mock('../uploadAudio', () => ({ uploadAudioBlob: async () => `/up-${++h.uploads}.wav` }));
vi.mock('../stemExport', () => ({ audioBufferToWav: () => new Blob(['wav']) }));
vi.mock('../renderProject', async (real) => ({ ...(await real<object>()), renderPlan: h.renderPlan }));

import { planProject } from '../renderProject';
import { clipsOf } from '../trackClips';
import {
  bounceTrack, editMarkerTime, editTrackTime, fadeTrack, flattenTrack, freezeTrack, isFrozen, normalizeTrack, readMarkers, reverseTrack, unfreezeTrack,
} from '../trackCommands';

const BPM = 120; // a beat is half a second
const buffer = (samples: number[], sampleRate = 2) => ({
  length: samples.length, numberOfChannels: 1, sampleRate, duration: samples.length / sampleRate,
  getChannelData: () => Float32Array.from(samples),
});
class FakeBuffer {
  data: Float32Array; length: number; numberOfChannels: number; sampleRate: number; duration: number;
  constructor(o: { length: number; numberOfChannels: number; sampleRate: number }) {
    this.length = o.length; this.numberOfChannels = o.numberOfChannels; this.sampleRate = o.sampleRate;
    this.duration = o.length / o.sampleRate; this.data = new Float32Array(o.length);
  }
  copyToChannel(d: Float32Array) { this.data.set(d); }
  getChannelData() { return this.data; }
}
const track = (over: object): StudioTrack => ({
  id: 't', name: 'Keys', kind: 'midi', type: 'midi', instrument: 'piano', notes: [], volume: 0.7, pan: 0.2, muted: false, solo: false,
  lengthBars: 4, startBar: 0, source: 'x', bpm: BPM, payload: {}, data: {}, sendA: -10, sendB: -60, ...over,
}) as unknown as StudioTrack;
const n = (step: number, over: object = {}) => ({ id: `n${step}`, note: 'C', octave: 4, step, length: 1, velocity: 100, ...over });
const keys = track({ notes: [n(0), n(8), n(16), n(20), n(32)] });
const voice = track({ id: 'v', name: 'Voice', type: 'audio', kind: 'audio', audioUrl: '/v.wav', lengthBars: 2 });
const steps = (t: StudioTrack | null) => t!.notes.map((x) => x.step).sort((a, b) => a - b);

beforeEach(() => {
  vi.stubGlobal('AudioBuffer', FakeBuffer);
  h.buffers.clear();
  h.renderPlan.mockReset().mockResolvedValue({ buffer: buffer([0.1, 0.2]), missing: [] });
});

describe('time on every track', () => {
  it('opens a gap at the playhead', () => {
    expect(steps(editTrackTime(keys, 'insert', 4, 8, { bpm: BPM }))).toEqual([0, 8, 48, 52, 64]);
    const cut = editTrackTime(voice, 'insert', 4, 4, { bpm: BPM })!;
    expect(clipsOf(cut).map((c) => [c.startBeat, c.endBeat, c.offsetBeat])).toEqual([[0, 4, 0], [8, 12, 4]]);
  });

  it('cuts bars out and closes up', () => {
    expect(steps(editTrackTime(keys, 'delete', 4, 4, { bpm: BPM }))).toEqual([0, 8, 16]);
    const cut = editTrackTime(voice, 'delete', 2, 4, { bpm: BPM })!;
    expect(clipsOf(cut).map((c) => [c.startBeat, c.endBeat, c.offsetBeat])).toEqual([[0, 2, 0], [2, 4, 6]]);
  });

  it('plays bars twice and moves the rest along', () => {
    const twice = editTrackTime(keys, 'duplicate', 4, 4, { bpm: BPM })!;
    expect(steps(twice)).toEqual([0, 8, 16, 20, 32, 36, 48]);
    expect(new Set(twice.notes.map((x) => x.id)).size).toBe(7);
  });

  it('stops a note that rings into the gap', () => {
    const long = track({ notes: [n(12, { length: 10 })] });
    expect(editTrackTime(long, 'insert', 4, 4, { bpm: BPM })!.notes).toMatchObject([{ step: 12, length: 4 }]);
  });

  it('leaves an empty track alone', () => {
    expect(editTrackTime(track({}), 'insert', 0, 4, { bpm: BPM })).toBeNull();
  });

  it('moves automation and section markers with the music', () => {
    const lane = track({ notes: [n(0)], automation: { volume: [{ id: 'a', bar: 0, value: 1 }, { id: 'b', bar: 2, value: 0 }] } });
    expect((editTrackTime(lane, 'insert', 4, 8, { bpm: BPM })!.automation as any).volume.map((p: any) => p.bar)).toEqual([0, 4]);
    const marks = readMarkers([{ id: 'a', beat: 0, label: 'Intro' }, { id: 'b', beat: 4, label: 'Verse' }, { id: 'c', beat: 8, label: 'Hook' }]);
    expect(editMarkerTime(marks, 'delete', 4, 4).map((m) => [m.label, m.beat])).toEqual([['Intro', 0], ['Hook', 4]]);
    expect(editMarkerTime(marks, 'duplicate', 4, 4).map((m) => m.beat)).toEqual([0, 4, 8, 12]);
  });
});

describe('markers in a project file', () => {
  it('reads the old ones, which were in bars', () => {
    expect(readMarkers([{ id: 'x', bar: 3, label: 'Hook' }])).toMatchObject([{ beat: 8, label: 'Hook' }]);
  });

  it('keeps nothing hostile', () => {
    expect(readMarkers('nope')).toEqual([]);
    const [m, ...rest] = readMarkers([
      { id: 1, beat: 4, label: 'L'.repeat(5000), color: 'red;background:url(//evil)' }, { beat: Infinity }, { beat: -4 }, null, { bar: 'x' },
    ]);
    expect(rest).toEqual([]);
    expect(m).toMatchObject({ id: '1', color: '#06b6d4', type: 'section' });
    expect(m.label).toHaveLength(60);
  });
});

describe('one track', () => {
  it('fades a recording at its edge, and notes through their volume lane', () => {
    expect(clipsOf(fadeTrack(voice, 'out', { bpm: BPM })!)[0]).toMatchObject({ fadeInBeats: 0, fadeOutBeats: 4 });
    const faded = fadeTrack(fadeTrack(keys, 'in', { bpm: BPM })!, 'out', { bpm: BPM })!;
    expect((faded.automation as any).volume.map((p: any) => [p.bar, p.value])).toEqual([[0, 0], [1, 0.7], [2, 0.7], [3, 0]]);
  });

  it('normalizes to the loudest moment that is really heard', async () => {
    // Two samples a second, so one a beat: the loud one is past the end of the clip.
    h.buffers.set('/v.wav', buffer([0.1, -0.25, 0.2, 0.1, 0.1, 0.1, 0.1, 0.1, 1]));
    const louder = await normalizeTrack(voice, BPM);
    expect(clipsOf(louder!)[0].gain).toBeCloseTo(0.95 / 0.25);
    expect((await normalizeTrack(track({ notes: [n(0, { velocity: 50 }), n(4, { velocity: 100 })] }), BPM))!.notes.map((x) => x.velocity)).toEqual([64, 127]);
  });

  it('says so when a recording will not load', async () => {
    await expect(normalizeTrack(voice, BPM)).rejects.toThrow('Could not load');
    await expect(reverseTrack(voice, BPM)).rejects.toThrow('Could not load');
  });

  it('reverses the sound of a recording, and each piece keeps its place', async () => {
    h.buffers.set('/v.wav', buffer([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
    const back = (await reverseTrack(voice, BPM))!;
    expect(back.audioUrl).toMatch(/^\/up-/);
    expect([...(h.buffers.get(back.audioUrl!) as FakeBuffer).data]).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(clipsOf(back)[0]).toMatchObject({ startBeat: 0, endBeat: 8, offsetBeat: 2 }); // it played beats 0-8 of 10
    expect(steps(await reverseTrack(track({ notes: [n(0, { length: 4 }), n(8)] }), BPM))).toEqual([0, 5]);
  });
});

describe('freeze and bounce', () => {
  it('swaps the track for its sound, with nothing applied twice, and gives it back', async () => {
    const drums = track({ id: 'd', name: 'Drums', notes: [n(0)], solo: true });
    const frozen = (await freezeTrack({ ...keys, muted: true }, [{ ...keys, muted: true }, drums], BPM))!;
    expect(frozen).toMatchObject({ id: 't', type: 'audio', notes: [], volume: 1, pan: 0, sendA: -60, lengthBars: 3 });
    expect(clipsOf(frozen)[0]).toMatchObject({ startBeat: 0, endBeat: 12 });
    // The frozen track must not make the project longer, or every other track plays an extra round.
    const before = planProject([keys, { ...drums, solo: false }], BPM, 16);
    const after = planProject([{ ...frozen, muted: false }, { ...drums, solo: false }], BPM, 16);
    expect(Math.max(...after.notes.map((x) => x.startSec))).toBeLessThan(6);
    expect(before.trackIds).toEqual(after.trackIds);

    expect(isFrozen(frozen)).toBe(true);
    expect(await freezeTrack(frozen, [frozen], BPM)).toBeNull();
    expect(unfreezeTrack({ ...frozen, name: 'Renamed' })).toMatchObject({ name: 'Renamed', type: 'midi', volume: 0.7, notes: keys.notes });
    expect(isFrozen(flattenTrack(frozen))).toBe(false);
    expect(flattenTrack(keys)).toBeNull();
  });

  it('bounces to a new track and never passes silence off as the sound', async () => {
    expect(await bounceTrack(keys, [keys], BPM)).toMatchObject({ name: 'Keys (Bounced)', source: 'bounced' });
    expect(await bounceTrack(track({}), [track({})], BPM)).toBeNull();
    h.renderPlan.mockResolvedValue({ buffer: buffer([0]), missing: ['piano'] });
    await expect(bounceTrack(keys, [keys], BPM)).rejects.toThrow('Could not load: piano');
  });
});
