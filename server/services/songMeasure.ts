/** Tempo, key and spectrum, worked out from the audio. Part of WebEar's analyzePcm. */

const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
// Krumhansl & Kessler's key profiles.
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const turnCache = new Map<number, { cos: Float32Array; sin: Float32Array }>();
function turns(size: number) {
  let t = turnCache.get(size);
  if (!t) {
    const angle = (i: number) => (-2 * Math.PI * i) / size;
    t = {
      cos: Float32Array.from({ length: size / 2 }, (_, i) => Math.cos(angle(i))),
      sin: Float32Array.from({ length: size / 2 }, (_, i) => Math.sin(angle(i))),
    };
    turnCache.set(size, t);
  }
  return t;
}

/** Magnitudes of a windowed frame; `size` is a power of two. */
export function spectrum(samples: Float32Array, start: number, size: number, window: Float32Array): Float32Array {
  const re = new Float32Array(size);
  const im = new Float32Array(size);
  for (let i = 0, j = 0; i < size; i++) {
    re[j] = samples[start + i] * window[i];
    let bit = size >> 1;
    while (j & bit) { j ^= bit; bit >>= 1; }
    j |= bit;
  }
  const turn = turns(size);
  for (let len = 2; len <= size; len <<= 1) {
    const step = size / len;
    for (let k = 0; k < len / 2; k++) {
      const wr = turn.cos[k * step];
      const wi = turn.sin[k * step];
      for (let i = k; i < size; i += len) {
        const j = i + len / 2;
        const xr = re[j] * wr - im[j] * wi;
        const xi = re[j] * wi + im[j] * wr;
        re[j] = re[i] - xr; im[j] = im[i] - xi;
        re[i] += xr; im[i] += xi;
      }
    }
  }
  const mag = new Float32Array(size / 2);
  for (let i = 0; i < mag.length; i++) mag[i] = Math.hypot(re[i], im[i]);
  return mag;
}

export const hann = (size: number): Float32Array =>
  Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));

/** Lets other requests through while a long song is measured. */
export function pacer(everyMs = 20): () => Promise<void> | undefined {
  let last = performance.now();
  return () => {
    if (performance.now() - last < everyMs) return undefined;
    return new Promise((next) => setImmediate(() => { last = performance.now(); next(); }));
  };
}

/** Every `factor`-th sample, averaged: enough for work that ignores the top end. */
function thin(samples: Float32Array, factor: number): Float32Array {
  if (factor <= 1) return samples;
  const out = new Float32Array(Math.floor(samples.length / factor));
  for (let i = 0; i < out.length; i++) {
    let sum = 0;
    for (let k = 0; k < factor; k++) sum += samples[i * factor + k];
    out[i] = sum / factor;
  }
  return out;
}

export interface Onsets { strength: Float32Array; fps: number }

/** How much new sound starts at each moment, about 86 looks a second. */
export async function measureOnsets(input: Float32Array, inputRate: number): Promise<Onsets> {
  const factor = Math.max(1, Math.round(inputRate / 22050));
  const samples = thin(input, factor);
  const rate = inputRate / factor;
  const size = 1024;
  const hop = 256;
  const window = hann(size);
  const breathe = pacer();
  const strength = new Float32Array(Math.max(0, Math.floor((samples.length - size) / hop) + 1));
  let last: Float32Array | null = null;
  for (let n = 0; n < strength.length; n++) {
    await breathe();
    const mag = spectrum(samples, n * hop, size, window);
    for (let i = 0; i < mag.length; i++) mag[i] = Math.log1p(mag[i]);
    let rise = 0;
    if (last) for (let i = 0; i < mag.length; i++) rise += Math.max(0, mag[i] - last[i]);
    strength[n] = rise;
    last = mag;
  }
  return { strength, fps: rate / hop };
}

/** The moments something is hit, in ms, with how hard. */
export function pickHits({ strength, fps }: Onsets): Array<{ ms: number; weight: number }> {
  const around = Math.round(fps * 0.25);
  const top = strength.reduce((a, b) => Math.max(a, b), 0);
  const hits: Array<{ ms: number; weight: number }> = [];
  if (top < 1) return hits;
  let sum = 0;
  for (let i = 0; i < Math.min(around, strength.length); i++) sum += strength[i];
  for (let i = 1; i < strength.length - 1; i++) {
    if (i + around < strength.length) sum += strength[i + around];
    if (i - around > 0) sum -= strength[i - around - 1];
    const mean = sum / (Math.min(strength.length - 1, i + around) - Math.max(0, i - around) + 1);
    const v = strength[i];
    if (v < strength[i - 1] || v <= strength[i + 1] || v < mean * 1.5 + top * 0.05) continue;
    const bend = strength[i - 1] - 2 * v + strength[i + 1];
    const shift = bend < 0 ? (0.5 * (strength[i - 1] - strength[i + 1])) / bend : 0;
    hits.push({ ms: ((i + shift) / fps) * 1000, weight: v - mean });
  }
  return hits;
}

export function measureTempo({ strength, fps }: Onsets, kicksMs: number[] = []): number | null {
  if (strength.length < fps * 6) return null;

  const mean = strength.reduce((a, b) => a + b, 0) / strength.length;
  const x = strength.map((v) => v - mean);
  const energy = x.reduce((a, b) => a + b * b, 0) / x.length;
  if (energy < 1e-6) return null;

  const maxLag = Math.min(x.length >> 1, Math.ceil(fps * 8) + 1);
  const match = new Float32Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = lag; i < x.length; i++) sum += x[i] * x[i - lag];
    match[lag] = sum / (x.length - lag) / energy;
  }
  const matchAt = (lag: number): number => {
    const i = Math.floor(lag);
    return i + 1 > maxLag ? 0 : match[i] + (match[i + 1] - match[i]) * (lag - i);
  };
  // Twice or half the speed fits a beat as well: lean to where songs live.
  const lean = (bpm: number) => Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);

  let best = { bpm: 0, score: 0 };
  for (let bpm = 60; bpm <= 190; bpm += 0.25) {
    const beat = (fps * 60) / bpm;
    let score = 0;
    let count = 0;
    for (let k = 1; k <= 8 && k * beat < maxLag; k++) { score += matchAt(k * beat); count++; }
    score = (score / count) * lean(bpm);
    if (score > best.score) best = { bpm, score };
  }
  if (best.score <= 0.08) return null;

  // A repeating bar also repeats at two thirds or three quarters of its speed.
  // The true tempo is the one whose sixteenths the hits land on. Kicks have the
  // first say: triplet hats fit the wrong tempo just as neatly.
  type Mark = { at: number; w: number };
  const lands = (marks: Mark[], bpm: number) => {
    const total = marks.reduce((a, h) => a + h.w, 0);
    let top = { bpm, fit: 0 };
    for (let b = bpm * 0.996; b <= bpm * 1.004; b += 0.02) {
      const turn = (2 * Math.PI * b * 4) / (60 * fps);
      let re = 0, im = 0;
      for (const h of marks) { re += h.w * Math.cos(turn * h.at); im += h.w * Math.sin(turn * h.at); }
      const fit = Math.hypot(re, im) / total;
      if (fit > top.fit) top = { bpm: b, fit };
    }
    return top;
  };
  const heavy: Mark[] = pickHits({ strength, fps }).map((h) => ({ at: (h.ms / 1000) * fps, w: h.weight }));
  if (heavy.length < 8) return best.bpm;
  const better = (marks: Mark[], margin: number) => {
    const first = lands(marks, best.bpm);
    let chosen = first;
    for (const ratio of [2 / 3, 3 / 4, 4 / 3, 3 / 2]) {
      const bpm = best.bpm * ratio;
      if (bpm < 60 || bpm > 190) continue;
      const other = lands(marks, bpm);
      if (other.fit > first.fit + margin && other.fit > chosen.fit) chosen = other;
    }
    return chosen === first ? null : chosen.bpm;
  };
  const kicks = kicksMs.map((ms) => ({ at: (ms / 1000) * fps, w: 1 }));
  const bpm = (kicks.length >= 12 && better(kicks, 0.3)) || better(heavy, 0.15) || lands(heavy, best.bpm).bpm;
  // Nobody counts a beat at 186: that is 93 with busy hats.
  return bpm > 175 ? bpm / 2 : bpm;
}

export async function measureKey(input: Float32Array, inputRate: number): Promise<string | null> {
  // Notes are read up to 2 kHz, so a quarter of the samples is plenty.
  const factor = Math.max(1, Math.floor(inputRate / 11000));
  const samples = thin(input, factor);
  const rate = inputRate / factor;
  const size = 4096;
  const breathe = pacer();
  const window = hann(size);
  const chroma = new Array<number>(12).fill(0);
  for (let at = 0; at + size <= samples.length; at += size / 2) {
    await breathe();
    const mag = spectrum(samples, at, size, window);
    for (let i = 1; i < mag.length - 1; i++) {
      const hz = (i * rate) / size;
      if (hz < 60 || hz > 2000 || mag[i] < mag[i - 1] || mag[i] < mag[i + 1]) continue;
      const note = Math.round(69 + 12 * Math.log2(hz / 440));
      chroma[((note % 12) + 12) % 12] += mag[i];
    }
  }
  if (!chroma.some((v) => v > 0)) return null;

  const fit = (profile: number[], root: number): number => {
    const mc = chroma.reduce((a, b) => a + b, 0) / 12;
    const mp = profile.reduce((a, b) => a + b, 0) / 12;
    let top = 0, a = 0, b = 0;
    for (let i = 0; i < 12; i++) {
      const c = chroma[(i + root) % 12] - mc;
      const p = profile[i] - mp;
      top += c * p; a += c * c; b += p * p;
    }
    return a > 0 ? top / Math.sqrt(a * b) : 0;
  };
  let best = { key: "", score: 0 };
  for (let root = 0; root < 12; root++) {
    for (const [mode, profile] of [["major", MAJOR], ["minor", MINOR]] as const) {
      const score = fit(profile, root);
      if (score > best.score) best = { key: `${NOTES[root]} ${mode}`, score };
    }
  }
  return best.score > 0.5 ? best.key : null;
}
