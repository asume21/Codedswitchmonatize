/**
 * Mastering, in the browser: free, nothing uploaded, no account needed.
 *
 * Brings a mix to streaming loudness (-14 LUFS, ITU-R BS.1770 with gating) and
 * holds its peaks under -1 dB with a look-ahead limiter. Pure numbers in, pure
 * numbers out, so it can be tested without an audio engine.
 */
export const TARGET_LUFS = -14;
export const CEILING_DB = -1;
/** Past this a quiet, noisy recording would only get louder noise. */
const MAX_GAIN_DB = 18;

const fromDb = (db: number) => 10 ** (db / 20);

type Coeffs = [b0: number, b1: number, b2: number, a1: number, a2: number];

/** The two K-weighting filters, for any sample rate. */
function kWeighting(rate: number): Coeffs[] {
  const shelf = (): Coeffs => {
    const k = Math.tan((Math.PI * 1681.974450955533) / rate);
    const q = 0.7071752369554196;
    const vh = 10 ** (3.999843853973347 / 20);
    const vb = vh ** 0.4996667741545416;
    const a0 = 1 + k / q + k * k;
    return [(vh + (vb * k) / q + k * k) / a0, (2 * (k * k - vh)) / a0, (vh - (vb * k) / q + k * k) / a0, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
  };
  const highPass = (): Coeffs => {
    const k = Math.tan((Math.PI * 38.13547087602444) / rate);
    const q = 0.5003270373238773;
    const a0 = 1 + k / q + k * k;
    return [1, -2, 1, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
  };
  return [shelf(), highPass()];
}

/** Integrated loudness in LUFS; -Infinity for silence. */
export function loudness(channels: Float32Array[], rate: number): number {
  const block = Math.round(rate * 0.4);
  const hop = Math.round(rate * 0.1);
  const length = channels[0]?.length ?? 0;
  const hops = Math.ceil(length / hop);
  const energy = new Float64Array(hops);
  for (const data of channels) {
    const [s, h] = kWeighting(rate);
    let s1 = 0, s2 = 0, h1 = 0, h2 = 0;
    for (let i = 0; i < length; i++) {
      const x = data[i];
      const y = s[0] * x + s1;
      s1 = s[1] * x - s[3] * y + s2;
      s2 = s[2] * x - s[4] * y;
      const z = h[0] * y + h1;
      h1 = h[1] * y - h[3] * z + h2;
      h2 = h[2] * y - h[4] * z;
      energy[Math.floor(i / hop)] += z * z;
    }
  }
  const blocks: number[] = [];
  for (let n = 0; n + 4 <= hops; n++) blocks.push((energy[n] + energy[n + 1] + energy[n + 2] + energy[n + 3]) / block);
  if (!blocks.length && length) blocks.push(energy.reduce((a, b) => a + b, 0) / length);
  const lufs = (power: number) => -0.691 + 10 * Math.log10(power);
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const audible = blocks.filter((p) => p > 0 && lufs(p) > -70);
  if (!audible.length) return -Infinity;
  const gate = lufs(mean(audible)) - 10;
  return lufs(mean(audible.filter((p) => lufs(p) > gate)));
}

/** Turn up by `gain`, never past the ceiling. Every channel moves together, so the stereo picture stays put. */
export function limit(channels: Float32Array[], rate: number, gain: number, ceiling = fromDb(CEILING_DB)): Float32Array[] {
  const length = channels[0].length;
  const ahead = Math.max(1, Math.round(rate * 0.005));
  const release = Math.exp(-1 / (rate * 0.12));
  // How far each moment must come down, counting the peak between two samples.
  const need = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let peak = 0;
    for (const d of channels) {
      const a = d[i - 1] ?? 0, b = d[i], c = d[i + 1] ?? 0, e = d[i + 2] ?? 0;
      peak = Math.max(peak, Math.abs(b), Math.abs((9 * (b + c) - a - e) / 16));
    }
    peak *= gain;
    need[i] = peak > ceiling ? ceiling / peak : 1;
  }
  // The lowest of the next few ms, then averaged over the same span: a smooth
  // slope that has fully arrived when the peak does.
  const out = channels.map(() => new Float32Array(length));
  const queue = new Int32Array(length + 1);
  let head = 0, tail = 0, next = 0, held = 1, sum = ahead;
  const past = new Float32Array(ahead).fill(1);
  for (let i = 0; i < length; i++) {
    for (; next < length && next < i + ahead; next++) {
      while (tail > head && need[queue[tail - 1]] >= need[next]) tail--;
      queue[tail++] = next;
    }
    while (queue[head] < i) head++;
    const lowest = need[queue[head]];
    held = lowest < held ? lowest : lowest + (held - lowest) * release;
    sum += held - past[i % ahead];
    past[i % ahead] = held;
    const level = gain * Math.min(sum / ahead, need[i]);
    for (let c = 0; c < channels.length; c++) out[c][i] = channels[c][i] * level;
  }
  return out;
}

export interface Mastered { channels: Float32Array[]; before: number; after: number }

/** Null when there is nothing to hear. */
export function masterSamples(channels: Float32Array[], rate: number): Mastered | null {
  const before = loudness(channels, rate);
  if (!Number.isFinite(before)) return null;
  let gainDb = Math.min(MAX_GAIN_DB, TARGET_LUFS - before);
  let result = limit(channels, rate, fromDb(gainDb));
  let after = loudness(result, rate);
  // Limiting takes some loudness back: aim again, twice at most.
  for (let pass = 0; pass < 2 && TARGET_LUFS - after > 0.3 && gainDb < MAX_GAIN_DB; pass++) {
    gainDb = Math.min(MAX_GAIN_DB, gainDb + (TARGET_LUFS - after));
    result = limit(channels, rate, fromDb(gainDb));
    after = loudness(result, rate);
  }
  return { channels: result, before, after };
}

export function masterBuffer(buffer: AudioBuffer): { buffer: AudioBuffer; before: number; after: number } | null {
  const mastered = masterSamples(Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)), buffer.sampleRate);
  if (!mastered) return null;
  const out = new AudioBuffer({ length: buffer.length, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
  mastered.channels.forEach((data, c) => out.copyToChannel(data as Float32Array<ArrayBuffer>, c));
  return { buffer: out, before: mastered.before, after: mastered.after };
}
