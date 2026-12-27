/**
 * What a Beat Lab pattern IS: how it is timed, how it is kept between visits,
 * and how it becomes notes in MIX. Live playback, the WAV export and Send to
 * MIX all ask patternHits(), so they cannot drift apart.
 */
import type { BeatKit, DrumSound } from '@/organism/performance/noteSound';

export interface DrumStep {
  active: boolean;
  velocity: number;
  probability: number;
  flam: boolean;
  /** 0 = none, 2–4 = that many hits in the step. */
  roll: number;
  /** Semitones, -12 to 12. */
  pitch: number;
}

export interface DrumTrack {
  id: string;
  name: string;
  color: string;
  pattern: DrumStep[];
  volume: number;
  pan: number;
  muted: boolean;
  solo: boolean;
}

export const PATTERN_LENGTHS = [8, 16, 32, 64];
export const emptyStep = (): DrumStep => ({ active: false, velocity: 100, probability: 100, flam: false, roll: 0, pitch: 0 });

export interface Feel { bpm: number; swing: number; groove: number }

/** One drum hit. `at` is in 16ths from the start of its step. */
export interface PatternHit { row: DrumTrack; at: number; velocity: number; pitch: number }

/** Swing delays every other 16th by up to a third of a step; the ones between stay on the grid. */
const swingOf = (step: number, swing: number) => (step % 2 === 1 ? (swing / 100) * 0.33 : 0);

export function patternHits(rows: DrumTrack[], step: number, feel: Feel, random: () => number = Math.random): PatternHit[] {
  const anySolo = rows.some((r) => r.solo);
  const stepSec = 60 / feel.bpm / 4;
  const late = swingOf(step, feel.swing);
  const hits: PatternHit[] = [];
  for (const row of rows) {
    const s = row.pattern[step];
    if (!s?.active || row.muted || (anySolo && !row.solo) || random() * 100 >= s.probability) continue;
    const backbeat = step % 4 >= 2;
    const boost = feel.groove > 0 ? 1 + (feel.groove / 200) * (backbeat ? 1 : -0.3) : 1;
    const velocity = Math.min(127, s.velocity * boost);
    const hit = (at: number, scale: number) => hits.push({ row, at: late + at, velocity: Math.max(1, velocity * scale), pitch: s.pitch });
    hit(0, 1);
    if (s.flam) hit(0.03 / stepSec, 0.6);
    for (let r = 1; r < s.roll; r++) hit(r / s.roll, 0.9 - r * 0.1);
  }
  return hits;
}

// ── MIX ────────────────────────────────────────────────────────────────────

/** Each Beat Lab row gets its own piano-roll key (General MIDI). */
const ROW_KEYS: Record<string, number> = {
  kick: 36, rim: 37, snare: 38, clap: 39, hihat: 42, tom3: 43, openhat: 46, tom: 47, tom2: 47, crash: 49,
  tom1: 50, ride: 51, bell: 53, perc: 54, fx: 55, cowbell: 56, vox: 57, foley: 58, conga: 63, shaker: 70,
};
const KEY_NAMES: Record<number, string> = {
  36: 'Kick', 37: 'Rim', 38: 'Snare', 39: 'Clap', 42: 'Hi-hat', 43: 'Low tom', 46: 'Open hat', 47: 'Tom', 49: 'Crash',
  50: 'High tom', 51: 'Ride', 53: 'Bell', 54: 'Perc', 55: 'FX', 56: 'Cowbell', 57: 'Vox', 58: 'Foley', 63: 'Conga', 70: 'Shaker',
};
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const keyOfRow = (id: string) => ROW_KEYS[id.toLowerCase()] ?? 54;

export interface DrumNote { id: string; step: number; length: number; velocity: number; note: string; octave: number; [key: string]: unknown }

const noteAt = (key: number, step: number, velocity: number, id: string): DrumNote => ({
  id, step, length: 1, velocity: Math.round(velocity), note: NOTE_NAMES[key % 12], octave: Math.floor(key / 12) - 1,
});

/** The pattern as notes on a MIX track, plus the recordings it was made with. */
export function patternForMix(
  rows: DrumTrack[], length: number, feel: Feel, masterVol: number, soundOf: (rowId: string) => string | undefined,
): { notes: DrumNote[]; kit: BeatKit } {
  const notes: DrumNote[] = [];
  for (let step = 0; step < length; step++) {
    for (const h of patternHits(rows, step, feel)) {
      notes.push({ ...noteAt(keyOfRow(h.row.id), step + h.at, h.velocity, crypto.randomUUID()), ...(h.pitch ? { tune: h.pitch } : {}) });
    }
  }
  const keys: Record<string, DrumSound> = {};
  for (const row of rows) {
    const url = soundOf(row.id);
    if (url) keys[keyOfRow(row.id)] = { url, rate: 1, gain: (row.volume / 100) * (masterVol / 100), ...(row.pan ? { pan: Math.max(-1, Math.min(1, row.pan / 50)) } : {}) };
  }
  return { notes, kit: { keys } };
}

// ── A MIX track shown as a grid ────────────────────────────────────────────

export function keyOf(note: { note?: string; octave?: number }): number {
  return ((note.octave ?? 2) + 1) * 12 + Math.max(0, NOTE_NAMES.indexOf(String(note.note ?? 'C').toUpperCase()));
}

export const keyName = (key: number) => KEY_NAMES[key] ?? `${NOTE_NAMES[key % 12]}${Math.floor(key / 12) - 1}`;

/** A swung or rolled hit belongs to the box it starts in; one a hair early, to the next. */
const cellOf = (note: { step?: number }) => Math.floor((note.step ?? 0) + 0.2);

/** The rows a drum track needs: the usual four, plus whatever else it plays. */
export function gridKeys(notes: Array<{ note?: string; octave?: number }>): number[] {
  return [...new Set([36, 38, 42, 46, ...notes.map(keyOf)])].sort((a, b) => a - b);
}

export function cellNotes<T extends { note?: string; octave?: number; step?: number }>(notes: T[], key: number, step: number): T[] {
  return notes.filter((n) => cellOf(n) === step && keyOf(n) === key);
}

/** Empty box: a hit on the grid. Full box: clears it. Every other note keeps its exact timing. */
export function toggleCell<T extends { note?: string; octave?: number; step?: number }>(notes: T[], key: number, step: number): Array<T | DrumNote> {
  const there = cellNotes(notes, key, step);
  return there.length ? notes.filter((n) => !there.includes(n)) : [...notes, noteAt(key, step, 100, crypto.randomUUID())];
}

// ── Kept between visits ────────────────────────────────────────────────────

export interface BeatLabState {
  kit: string;
  length: number;
  rows: DrumTrack[];
  other: DrumTrack[] | null;
  variation: 'A' | 'B';
  bpm: number;
  /** The project's tempo when this was saved: if it has moved since, the project wins. */
  projectBpm: number;
  swing: number;
  groove: number;
  humanize: number;
  masterVol: number;
  genre: string;
}

type SavedStep = [index: number, velocity: number, probability: number, flam: 0 | 1, roll: number, pitch: number];
interface SavedRow { id: string; volume: number; pan: number; muted: boolean; solo: boolean; steps: SavedStep[] }

const packRows = (rows: DrumTrack[]): SavedRow[] => rows.map(({ id, volume, pan, muted, solo, pattern }) => ({
  id, volume, pan, muted, solo,
  steps: pattern.flatMap((s, i): SavedStep[] => (s.active ? [[i, Math.round(s.velocity), s.probability, s.flam ? 1 : 0, s.roll, s.pitch]] : [])),
}));

export function packBeatLab(state: BeatLabState): string {
  return JSON.stringify({ ...state, v: 1, rows: packRows(state.rows), other: state.other && packRows(state.other) });
}

const num = (value: unknown, min: number, max: number, fallback: number) => {
  const n = typeof value === 'number' ? value : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Names and colours come from the kit, never from what was saved. */
function unpackRows(saved: unknown, blank: DrumTrack[], length: number): DrumTrack[] {
  const list = Array.isArray(saved) ? (saved as Partial<SavedRow>[]) : [];
  return blank.map((row) => {
    const from = list.find((r) => r?.id === row.id);
    if (!from) return row;
    const pattern = row.pattern.map((s) => ({ ...s }));
    for (const step of Array.isArray(from.steps) ? from.steps.slice(0, length) : []) {
      if (!Array.isArray(step) || !Number.isInteger(step[0]) || !pattern[step[0]]) continue;
      pattern[step[0]] = {
        active: true, velocity: num(step[1], 1, 127, 100), probability: num(step[2], 0, 100, 100),
        flam: step[3] === 1, roll: Math.round(num(step[4], 0, 4, 0)), pitch: num(step[5], -12, 12, 0),
      };
    }
    return { ...row, pattern, volume: num(from.volume, 0, 100, 80), pan: num(from.pan, -50, 50, 0), muted: from.muted === true, solo: from.solo === true };
  });
}

/** Null when there is nothing usable. `blankKit` gives a kit's empty rows, or null if there is no such kit. */
export function unpackBeatLab(text: string | null, blankKit: (kit: string, length: number) => DrumTrack[] | null): BeatLabState | null {
  try {
    const raw = JSON.parse(text ?? 'null') as (Partial<BeatLabState> & { v?: number }) | null;
    if (raw?.v !== 1 || typeof raw.kit !== 'string') return null;
    const length = PATTERN_LENGTHS.includes(raw.length as number) ? raw.length! : 16;
    const blank = blankKit(raw.kit, length);
    if (!blank) return null;
    return {
      kit: raw.kit,
      length,
      rows: unpackRows(raw.rows, blank, length),
      other: raw.other ? unpackRows(raw.other, blank, length) : null,
      variation: raw.variation === 'B' ? 'B' : 'A',
      bpm: num(raw.bpm, 40, 240, 90),
      projectBpm: num(raw.projectBpm, 0, 400, 0),
      swing: num(raw.swing, 0, 100, 0),
      groove: num(raw.groove, 0, 100, 0),
      humanize: num(raw.humanize, 0, 100, 0),
      masterVol: num(raw.masterVol, 0, 100, 80),
      genre: typeof raw.genre === 'string' ? raw.genre : '',
    };
  } catch {
    return null;
  }
}
