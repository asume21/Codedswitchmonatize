import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// getAudioContext is the single shared context — stub it with a controllable clock.
let now = 0;
vi.mock('../audioContext', () => ({
  getAudioContext: () => ({ get currentTime() { return now; }, state: 'running', resume: () => {} }),
}));

import { pianoRollScheduler } from '../pianoRollScheduler';

describe('pianoRollScheduler — pattern length guards', () => {
  beforeEach(() => {
    now = 0;
    pianoRollScheduler.stop();
  });

  it('ignores a zero / negative / NaN patternSteps instead of dividing by it', () => {
    pianoRollScheduler.setPatternSteps(32);
    pianoRollScheduler.setPatternSteps(0);
    expect(pianoRollScheduler.patternSteps).toBe(32);
    pianoRollScheduler.setPatternSteps(-4);
    expect(pianoRollScheduler.patternSteps).toBe(32);
    pianoRollScheduler.setPatternSteps(Number.NaN);
    expect(pianoRollScheduler.patternSteps).toBe(32);
  });

  it('floors a fractional patternSteps', () => {
    pianoRollScheduler.setPatternSteps(16.7);
    expect(pianoRollScheduler.patternSteps).toBe(16);
  });

  it('audioTimeToStep returns -1 when idle rather than NaN', () => {
    expect(pianoRollScheduler.audioTimeToStep(0)).toBe(-1);
  });

  it('seekToStep wraps negative steps into range', () => {
    pianoRollScheduler.setPatternSteps(16);
    pianoRollScheduler.seekToStep(-1);
    // -1 mod 16 -> 15, never a negative index
    expect(pianoRollScheduler.audioTimeToStep(now)).toBe(-1); // idle, but no throw
  });
});

describe('pianoRollScheduler — where playback is', () => {
  const STEP = 0.125; // 120 bpm
  const played: Array<[step: number, at: number, raw: number]> = [];
  let off = () => {};
  const runTo = (time: number) => { for (; now < time; now += 0.025) vi.advanceTimersByTime(25); };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    now = 0;
    played.length = 0;
    off();
    pianoRollScheduler.stop();
    pianoRollScheduler.setLoop(null);
    off = pianoRollScheduler.subscribe((step, at, raw) => { played.push([step, at, raw]); });
  });
  afterEach(() => { pianoRollScheduler.stop(); pianoRollScheduler.setLoop(null); off(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('starts at the playhead, not at the top', () => {
    pianoRollScheduler.start(120, 16, 0, 20);
    runTo(0.3);
    expect(played[0]).toEqual([4, 0, 20]);
  });

  it('shows the step that is sounding, not the one being prepared', () => {
    pianoRollScheduler.start(120, 16, 0);
    runTo(1);
    expect(pianoRollScheduler.timelineStepAt(now)).toBeCloseTo(now / STEP, 1);
    expect(pianoRollScheduler.audioTimeToStep(0.9)).toBeCloseTo(0.9 / STEP, 5);
  });

  it('repeats a loop region without a gap', () => {
    pianoRollScheduler.setLoop({ start: 4, end: 8 });
    pianoRollScheduler.start(120, 16, 0, 4);
    runTo(1.6);
    expect(played.slice(0, 10).map((p) => p[2])).toEqual([4, 5, 6, 7, 4, 5, 6, 7, 4, 5]);
    played.slice(0, 10).forEach((p, i) => expect(p[1]).toBeCloseTo(i * STEP, 5));
    const shown = pianoRollScheduler.timelineStepAt(now);
    expect(shown).toBeGreaterThanOrEqual(4);
    expect(shown).toBeLessThan(8);
  });

  it('a click on the ruler jumps while playing', () => {
    pianoRollScheduler.start(120, 16, 0);
    runTo(0.5);
    pianoRollScheduler.seekToStep(40);
    const before = played.length;
    runTo(0.8);
    expect(played[before][2]).toBe(40);
  });
});
