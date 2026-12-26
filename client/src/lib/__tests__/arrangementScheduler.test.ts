import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ step: null as null | ((s: number, t: number, raw: number) => void), starts: [] as number[][], gains: [] as any[] }));
vi.mock('../pianoRollScheduler', () => ({
  pianoRollScheduler: { bpm: 120, subscribe: (cb: any) => { h.step = cb; return () => { h.step = null; }; } },
}));
vi.mock('../audioContext', () => ({
  getAudioContext: () => ({
    currentTime: 0, destination: {},
    createBufferSource: () => ({ connect() {}, stop() {}, start: (...a: number[]) => h.starts.push(a) }),
    createGain: () => {
      const g = { connect() {}, gain: { value: 1, setTargetAtTime: vi.fn(), setValueAtTime() {}, linearRampToValueAtTime() {} } };
      h.gains.push(g); return g;
    },
  }),
}));
import { arrangementScheduler as s } from '../arrangementScheduler';
import { createArrangementClip } from '@/types/studioTracks';

const voice = (startBeat: number, endBeat: number) =>
  createArrangementClip({ id: 'v', name: 'v', type: 'audio', audioUrl: '/v', startBeat, endBeat });
const run = (steps: number, loop: number) => { for (let i = 0; i < steps; i++) h.step?.(i % loop, i * 0.125, i); };

describe('audio tracks under the piano roll', () => {
  beforeEach(() => { s.stop(); s.clearAll(); h.starts = []; h.gains = []; s.setAudioBuffer('/v', {} as AudioBuffer); });

  it('starts a voice exactly where it was recorded, between two steps', () => {
    s.setClips('t', [voice(1.6, 8)]);
    s.start(0, Infinity, 32);
    run(32, 32);
    expect(h.starts).toHaveLength(1);
    expect(h.starts[0][0]).toBeCloseTo(0.8, 5); // 1.6 beats at 120
    expect(h.starts[0][1]).toBeCloseTo(0, 5);
  });

  it('plays again each time the pattern comes round, but never cuts a longer voice', () => {
    s.setClips('t', [voice(0, 12)]); // 12 beats over an 8-beat pattern: back at beat 16
    s.start(0, Infinity, 32);
    run(130, 32);
    expect(h.starts.map((a) => a[0])).toEqual([0, 8, 16]);
  });

  it('mutes a voice that is already sounding', () => {
    s.setClips('t', [voice(0, 8)]);
    s.start(0, Infinity, 32);
    run(2, 32);
    s.setClips('t', [voice(0, 8)], true);
    expect(h.gains[0].gain.setTargetAtTime).toHaveBeenCalledWith(0, 0, 0.01);
  });
});
