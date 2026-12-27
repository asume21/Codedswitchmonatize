import { describe, expect, it } from "vitest";
import { measureKey, measureOnsets, measureTempo } from "../songMeasure";

const RATE = 22050;
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

function clicks(bpm: number, seconds = 20, eighths = true): Float32Array {
  const out = new Float32Array(RATE * seconds);
  const step = (60 / bpm) * RATE / (eighths ? 2 : 1);
  for (let n = 0; n * step < out.length; n++) {
    const strong = !eighths || n % 2 === 0;
    for (let i = 0; i < 1500 && Math.round(n * step) + i < out.length; i++) {
      out[Math.round(n * step) + i] += (strong ? 0.8 : 0.25) * Math.sin(i * (strong ? 0.02 : 1.7)) * Math.exp(-i / 250);
    }
  }
  return out;
}

function chords(list: number[][], secondsEach = 2): Float32Array {
  const out = new Float32Array(RATE * secondsEach * list.length);
  list.forEach((notes, c) => {
    for (let i = 0; i < RATE * secondsEach; i++) {
      for (const n of notes) out[c * RATE * secondsEach + i] += 0.12 * Math.sin((2 * Math.PI * hz(n) * i) / RATE);
    }
  });
  return out;
}

const tempo = async (samples: Float32Array) => measureTempo(await measureOnsets(samples, RATE));

describe("measureTempo", () => {
  it.each([82, 96, 120, 140, 160])("hears %i BPM", async (bpm) => {
    expect(Math.abs((await tempo(clicks(bpm)))! - bpm)).toBeLessThanOrEqual(0.5);
  });
  it("says nothing about silence or a clip too short to tell", async () => {
    expect(await tempo(new Float32Array(RATE * 20))).toBeNull();
    expect(await tempo(clicks(120, 3))).toBeNull();
  });
});

describe("telling a tempo from its cousin", () => {
  it("lets the kicks decide when triplet hats fit both", async () => {
    // 85.3 BPM trap: kicks on the sixteenths, hats in eighth-note triplets.
    const beat = 60000 / 85.333;
    const out = new Float32Array(RATE * 45);
    const kicks: number[] = [];
    const hit = (ms: number, gain: number, turn: number, fade: number) => {
      const at = Math.round((ms / 1000) * RATE);
      for (let i = 0; i < fade * 6 && at + i < out.length; i++) out[at + i] += gain * Math.sin(i * turn) * Math.exp(-i / fade);
    };
    for (let b = 0; b * beat < 44000; b += 2) {
      for (const s of [0, 0.25, 0.5]) { kicks.push((b + s) * beat); hit((b + s) * beat, 0.8, 0.02, 900); }
      for (let t = 0; t < 12; t++) hit((b + t / 6) * beat, 0.2, 1.9, 150);
    }
    const bpm = measureTempo(await measureOnsets(out, RATE), kicks)!;
    expect(Math.min(Math.abs(bpm - 85.333), Math.abs(bpm - 170.667))).toBeLessThan(0.5);
  });
});

describe("measureKey", () => {
  it("hears A minor in Am F C E", async () => {
    expect(await measureKey(chords([[57, 60, 64], [53, 57, 60], [60, 64, 67], [52, 56, 59], [57, 60, 64]]), RATE)).toBe("A minor");
  });
  it("hears D major in D G A D", async () => {
    expect(await measureKey(chords([[62, 66, 69], [55, 59, 62], [57, 61, 64], [62, 66, 69]]), RATE)).toBe("D major");
  });
  it("says nothing about silence", async () => {
    expect(await measureKey(new Float32Array(RATE * 5), RATE)).toBeNull();
  });
});
