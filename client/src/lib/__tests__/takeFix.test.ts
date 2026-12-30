import { describe, expect, it, vi } from 'vitest';
vi.mock('../audioContext', () => ({ getAudioContext: vi.fn(), resumeAudioContext: vi.fn() }));
import { beatDelay, joinPieces, spliceVoice } from '../takeFix';

const fill = (n: number, v: number) => new Float32Array(n).fill(v);

describe('putting a new part into a take', () => {
  it('replaces only that part, with a fade at each edge, and leaves the old take alone', () => {
    const old = [fill(100, 1), fill(100, 0.5)];
    const [left, right] = spliceVoice(old, [fill(100, -1)], 0, 20, 60, 4);
    expect([left[19], left[22], left[40], left[58], left[60]]).toEqual([1, 0, -1, 0, 1]);
    expect(right[40]).toBe(-1); // one mic channel fills both
    expect(old[0][40]).toBe(1);
  });

  it('puts each sample at its own place, and runs to the end without a fade', () => {
    const ramp = Float32Array.from({ length: 50 }, (_, i) => i);
    const [out] = spliceVoice([fill(60, 0)], [ramp], 20, 30, 60, 1);
    expect([out[29], out[31], out[59]]).toEqual([0, 11, 39]);
  });

  it('never goes past what was recorded', () => {
    const [out] = spliceVoice([fill(60, 1)], [fill(10, 5)], 30, 20, 60, 1);
    expect([out[25], out[35], out[45]]).toEqual([1, 5, 1]);
  });

  it('a lost piece is a gap, not a shift', () => {
    const joined = joinPieces([{ frame: 100, channels: [fill(4, 1)] }, { frame: 108, channels: [fill(4, 2), fill(4, 3)] }])!;
    expect([...joined.channels[0]]).toEqual([1, 1, 1, 1, 0, 0, 0, 0, 2, 2, 2, 2]);
    expect(joined.channels[1][8]).toBe(3);
    expect(joinPieces([])).toBeNull();
  });
});

describe('the beat inside a mic recording', () => {
  let seed = 7;
  const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823 - 1; };
  const beat = Float32Array.from({ length: 48000 * 3 }, () => noise() * 0.3);

  it('is found under a voice, wherever the recording starts', () => {
    const late = 4800; // 100 ms
    const mic = Float32Array.from({ length: 48000 * 2 }, (_, i) => (beat[i + 24000 - late] ?? 0) * 3 + Math.sin(i / 40) * 0.3);
    expect(beatDelay(mic, beat, 48000, 24000)).toBeCloseTo(0.1, 2);
  });

  it('is null when the mic does not hear it, or there is too little to compare', () => {
    expect(beatDelay(Float32Array.from({ length: 96000 }, noise), beat, 48000)).toBeNull();
    expect(beatDelay(beat.slice(0, 1000), beat, 48000)).toBeNull();
  });
});
