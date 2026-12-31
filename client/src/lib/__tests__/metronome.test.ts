// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ steps: new Set<(step: number, at: number, raw: number) => void>(), clicks: [] as Array<{ hz: number; at: number }> }));
vi.mock('../pianoRollScheduler', () => ({ pianoRollScheduler: { subscribe: (cb: any) => { h.steps.add(cb); return () => h.steps.delete(cb); } } }));
vi.mock('../audioContext', () => ({
  getAudioContext: () => ({
    destination: {},
    createGain: () => ({ gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} }),
    createOscillator: () => {
      const frequency = { value: 0 };
      return { frequency, connect: (g: unknown) => g, start: (at: number) => h.clicks.push({ hz: frequency.value, at }), stop() {} };
    },
  }),
}));
import { DEFAULT_CLICK_LEVEL, readClickLevel, saveClickLevel, startMetronome } from '../metronome';

const bar = () => { for (let s = 0; s < 16; s++) h.steps.forEach((cb) => cb(s, s / 8, s)); };

describe('the metronome', () => {
  beforeEach(() => { h.steps.clear(); h.clicks = []; localStorage.clear(); });

  it('clicks once a beat, higher on the first, until it is stopped', () => {
    const stop = startMetronome(() => 0.5);
    bar();
    expect(h.clicks.map((c) => c.at)).toEqual([0, 0.5, 1, 1.5]);
    expect(h.clicks[0].hz).toBeGreaterThan(h.clicks[1].hz);
    expect(h.clicks[1].hz).toBe(h.clicks[3].hz);
    stop();
    bar();
    expect(h.clicks).toHaveLength(4);
  });

  it('is silent at zero, and remembers its level', () => {
    startMetronome(() => 0);
    bar();
    expect(h.clicks).toHaveLength(0);
    saveClickLevel(0.2);
    expect(readClickLevel()).toBe(0.2);
    localStorage.setItem('studio:metronome:level', 'loud');
    expect(readClickLevel()).toBe(DEFAULT_CLICK_LEVEL);
  });
});
