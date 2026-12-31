/**
 * MIX's click. It goes straight to the speakers: never through the mixer, so it
 * is not in an export.
 */
import { getAudioContext } from './audioContext';
import { pianoRollScheduler } from './pianoRollScheduler';

const KEY = 'studio:metronome:level';
export const DEFAULT_CLICK_LEVEL = 0.5;

export function readClickLevel(): number {
  try {
    const saved = Number(localStorage.getItem(KEY) ?? DEFAULT_CLICK_LEVEL);
    return saved >= 0 && saved <= 1 ? saved : DEFAULT_CLICK_LEVEL;
  } catch {
    return DEFAULT_CLICK_LEVEL;
  }
}

export function saveClickLevel(level: number): void {
  try { localStorage.setItem(KEY, String(level)); } catch { /* private browser */ }
}

/** One click, higher on the first beat of the bar. */
export function click(ctx: AudioContext, at: number, first: boolean, level: number): void {
  if (level <= 0) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = first ? 1760 : 1175;
  gain.gain.setValueAtTime(level * (first ? 0.5 : 0.35), at);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + 0.06);
  osc.onended = () => gain.disconnect();
}

/** Clicks with Play until the returned function is called. */
export function startMetronome(level: () => number): () => void {
  return pianoRollScheduler.subscribe((_step, audioTime, rawStep) => {
    if (rawStep % 4 !== 0) return;
    const ctx = getAudioContext();
    if (ctx) click(ctx, audioTime, rawStep % 16 === 0, level());
  });
}
