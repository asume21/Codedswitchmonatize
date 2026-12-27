import { describe, expect, it } from "vitest";
import { analyzePcm } from "../mcpAudioAnalysis";
import { decodeAudio, SAMPLE_RATE } from "../audioDecode";
import { findKicks, measureGroove } from "../rhythm";
import { measureOnsets, pickHits } from "../songMeasure";

const heard = async (samples: Float32Array) =>
  findKicks(samples, SAMPLE_RATE, pickHits(await measureOnsets(samples, SAMPLE_RATE)).map((h) => h.ms));

function wav(channels: Float32Array[]): Buffer {
  const n = channels[0].length, c = channels.length;
  const b = Buffer.alloc(44 + n * c * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * c * 2, 4); b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(c, 22);
  b.writeUInt32LE(SAMPLE_RATE, 24); b.writeUInt32LE(SAMPLE_RATE * c * 2, 28);
  b.writeUInt16LE(c * 2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * c * 2, 40);
  for (let i = 0; i < n; i++) for (let k = 0; k < c; k++)
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, channels[k][i])) * 32767), 44 + (i * c + k) * 2);
  return b;
}
const tone = (hz: number, gain: number, seconds = 3) =>
  Float32Array.from({ length: SAMPLE_RATE * seconds }, (_, i) => gain * Math.sin((2 * Math.PI * hz * i) / SAMPLE_RATE));

function kicks(timesMs: number[], gain = 0.8): Float32Array {
  const out = new Float32Array(Math.ceil(((timesMs[timesMs.length - 1] + 600) / 1000) * SAMPLE_RATE));
  for (const ms of timesMs) {
    const at = Math.round((ms / 1000) * SAMPLE_RATE);
    for (let i = 0; i < 0.2 * SAMPLE_RATE && at + i < out.length; i++)
      out[at + i] += gain * Math.exp(-i / (0.05 * SAMPLE_RATE)) * Math.sin((2 * Math.PI * 55 * i) / SAMPLE_RATE);
  }
  return out;
}

describe("opening audio", () => {
  it("measures loudness, width and phase from the real channels", async () => {
    const t = tone(440, 0.25);
    const mono = await decodeAudio(wav([t]));
    expect(mono.facts.channels).toBe(1);
    expect(mono.samples.length).toBe(t.length);
    expect(mono.facts.loudnessLufs).toBeGreaterThan(-16);
    expect(mono.facts.loudnessLufs).toBeLessThan(-11);
    expect(mono.facts.truePeakDb).toBeCloseTo(-12, 0);
    const flipped = await decodeAudio(wav([t, t.map((s) => -s)]));
    expect(flipped.facts.phaseCorrelation).toBeCloseTo(-1, 2);
    expect(flipped.facts.stereoWidth).toBeCloseTo(1, 2);
  });

  it("sees clipping on one side that a mono mix would hide", async () => {
    const { samples, sampleRate, facts } = await decodeAudio(wav([tone(100, 3), tone(100, 0)]));
    expect((await analyzePcm(samples, sampleRate, facts)).hasClipping).toBe(true);
  });

  it("refuses junk, empty and hostile input without hanging", async () => {
    await expect(decodeAudio(Buffer.alloc(5_000_000, 7))).rejects.toThrow(/could not be read/);
    await expect(decodeAudio(Buffer.alloc(0))).rejects.toThrow(/empty/);
    await expect(decodeAudio(Buffer.from("#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n"))).rejects.toThrow();
  });

  it("silence gives numbers a page can show", async () => {
    const { samples, sampleRate, facts } = await decodeAudio(wav([new Float32Array(SAMPLE_RATE * 2)]));
    const report = await analyzePcm(samples, sampleRate, facts);
    expect(report.isSilent).toBe(true);
    expect(facts.loudnessLufs).toBeNull();
    for (const v of Object.values(JSON.parse(JSON.stringify(report)))) expect(v).not.toBeNaN();
    expect(JSON.parse(JSON.stringify(report)).rmsDb).toEqual(expect.any(Number));
  });
});

describe("groove", () => {
  const step = 60000 / 92.4 / 4;
  const pattern = [0, 3, 4, 8, 11, 12];
  const beat = (swingMs = 0, stray = (_: number) => 0) =>
    Array.from({ length: 8 }, (_, bar) => pattern.map((s, i) => 200 + (bar * 16 + s) * step + (s % 2 ? swingMs : 0) + stray(bar * 6 + i))).flat();

  it("hears kicks at any level", async () => {
    for (const gain of [0.8, 0.05]) {
      const found = await heard(kicks(beat(), gain));
      expect(found.length).toBe(48);
    }
  });
  it("calls a steady beat steady, even from a rounded tempo", async () => {
    const g = measureGroove(await heard(kicks(beat())), 92);
    expect(g.bpm).toBeCloseTo(92.4, 0);
    expect(g.consistency).toBeGreaterThan(85);
    expect(g.swingPercent).toBeCloseTo(50, -0.5);
    expect(g.hits[0]).toMatchObject({ bar: 1, beat: 1, sixteenth: 1 });
  });
  it("measures triplet swing as swing, not sloppiness", () => {
    const g = measureGroove(beat(step / 3), 92.4);
    expect(g.swingPercent!).toBeGreaterThan(63);
    expect(g.swingPercent!).toBeLessThan(70);
    expect(g.consistency).toBeGreaterThan(85);
  });
  it("marks a sloppy beat down", () => {
    const g = measureGroove(beat(0, (i) => ((i * 37) % 61) - 30), 92.4);
    expect(g.consistency).toBeLessThan(50);
  });
});
