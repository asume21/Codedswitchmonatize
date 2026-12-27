/** How hits sit against the beat. Shared by WebEar's analysis and its groove score. */
export interface Grid {
  /** The tempo the hits really keep, with its decimals. */
  bpm: number;
  /** Length of one sixteenth. */
  stepMs: number;
  /** Where the first grid line falls. */
  offsetMs: number;
}

const wrap = (x: number, size: number): number => ((x % size) + size) % size;

/**
 * The grid of sixteenths the hits fit best, at a tempo within `slack` of the
 * given one: a whole-number tempo slides off the beat within half a minute.
 */
export function fitGrid(hitsMs: number[], bpm: number, slack = 0.006): Grid {
  const span = Math.max(1000, hitsMs[hitsMs.length - 1] - hitsMs[0]) / 60000;
  const stepSize = Math.max(0.005, 0.025 / span);
  let best = { fit: -1, bpm, angle: 0 };
  for (let n = -Math.ceil((bpm * slack) / stepSize); n <= Math.ceil((bpm * slack) / stepSize); n++) {
    const candidate = bpm + n * stepSize;
    const step = 15000 / candidate;
    let x = 0, y = 0;
    for (const t of hitsMs) {
      const angle = (2 * Math.PI * t) / step;
      x += Math.cos(angle);
      y += Math.sin(angle);
    }
    const fit = Math.hypot(x, y);
    if (fit > best.fit + 1e-9) best = { fit, bpm: candidate, angle: Math.atan2(y, x) };
  }
  const stepMs = 15000 / best.bpm;
  return { bpm: best.bpm, stepMs, offsetMs: wrap((best.angle / (2 * Math.PI)) * stepMs, stepMs) };
}

/** How far each hit lands from its nearest grid line; below zero is early. */
export function deviations(hitsMs: number[], grid: Grid): number[] {
  return hitsMs.map((t) => {
    const from = wrap(t - grid.offsetMs + grid.stepMs / 2, grid.stepMs) - grid.stepMs / 2;
    return from;
  });
}

export function spread(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length);
}

export interface Hit { ms: number; gridMs: number; offMs: number; bar: number; beat: number; sixteenth: number }

export interface Groove {
  bpm: number;
  stepMs: number;
  hits: Hit[];
  meanOffMs: number;
  jitterMs: number;
  /** 0 to 100. */
  consistency: number;
  /** 50 is straight, 66.7 a triplet; null when nothing lands between the eighths. */
  swingPercent: number | null;
}

export function measureGroove(hitsMs: number[], bpm: number, slack?: number): Groove {
  const grid = fitGrid(hitsMs, bpm, slack);
  const steps = hitsMs.map((t) => Math.round((t - grid.offsetMs) / grid.stepMs));

  // Which of the four sixteenths is the beat: the one most hits land on.
  const votes = [0, 0, 0, 0];
  steps.forEach((s) => votes[wrap(s, 4)]++);
  const down = votes.indexOf(Math.max(...votes));
  const first = steps.find((s) => wrap(s, 4) === down) ?? steps[0];
  const barStart = first - (first > steps[0] ? 4 : 0);

  const off = deviations(hitsMs, grid);
  const between = off.filter((_, i) => wrap(steps[i] - down, 2) === 1);
  const onEighth = off.filter((_, i) => wrap(steps[i] - down, 2) === 0);
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / (v.length || 1);
  const late = between.length >= 2 && onEighth.length ? mean(between) - mean(onEighth) : null;

  // Swing is a choice, not sloppiness: judge each half against its own average.
  const jitterMs = spread([...onEighth.map((v) => v - mean(onEighth)), ...between.map((v) => v - mean(between))]);
  return {
    bpm: grid.bpm,
    stepMs: grid.stepMs,
    hits: hitsMs.map((ms, i) => {
      const at = steps[i] - barStart;
      return {
        ms, gridMs: ms - off[i], offMs: off[i],
        bar: Math.floor(at / 16) + 1, beat: Math.floor(wrap(at, 16) / 4) + 1, sixteenth: wrap(at, 4) + 1,
      };
    }),
    meanOffMs: mean(off.map(Math.abs)),
    jitterMs,
    consistency: Math.max(0, Math.min(100, Math.round(100 * (1 - jitterMs / 25)))),
    swingPercent: late === null ? null : Math.max(45, Math.min(80, ((grid.stepMs + late) / (2 * grid.stepMs)) * 100)),
  };
}

/**
 * Kick hits: jumps in the energy below about 140 Hz that start with an audible
 * hit. A long 808 note swells without one, and is not a second kick.
 */
export function findKicks(samples: Float32Array, sampleRate: number, hitsMs: number[]): number[] {
  const HOP = 128;
  const SMOOTH = 0.02 * (44100 / sampleRate);
  const low = new Float32Array(samples.length);
  for (let i = 0, y = 0, z = 0; i < samples.length; i++) {
    y += SMOOTH * (samples[i] - y);
    z += SMOOTH * (y - z);
    low[i] = z;
  }
  const levels: number[] = [];
  for (let at = 0; at + 512 <= low.length; at += HOP) {
    let e = 0;
    for (let i = at; i < at + 512; i++) e += low[i] * low[i];
    levels.push(Math.sqrt(e / 512));
  }
  const loudest = levels.reduce((a, b) => Math.max(a, b), 0);
  if (loudest < 0.004) return [];
  // Relative to the clip's own level, so a quiet beat is heard as well as a loud one.
  const rise = levels.map((v, i) => Math.max(0, v - (levels[i - 4] ?? 0)));
  const need = rise.reduce((a, b) => Math.max(a, b), 0) * 0.3;
  const msPerHop = (HOP / sampleRate) * 1000;
  const hits: number[] = [];
  let last = -Infinity;
  let h = 0;
  for (let i = 1; i < rise.length - 1; i++) {
    if (rise[i] < need || rise[i] < rise[i - 1] || rise[i] <= rise[i + 1]) continue;
    const rough = i * msPerHop;
    while (h + 1 < hitsMs.length && Math.abs(hitsMs[h + 1] - rough) <= Math.abs(hitsMs[h] - rough)) h++;
    if (!hitsMs.length || Math.abs(hitsMs[h] - rough) > 40 || hitsMs[h] - last < 110) continue;
    last = hitsMs[h];
    hits.push(last);
  }
  return hits;
}
