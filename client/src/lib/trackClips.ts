/**
 * Cutting, moving, copying and deleting pieces of a track in the arrangement.
 *
 * An audio track's clips are windows onto its recording. A note track's clips
 * only mark stretches of the timeline: `track.notes` stays the one list the
 * piano roll, Play and Export all read, so every edit here is an edit to it.
 */
import { createArrangementClip, type ArrangementClip } from '@/types/studioTracks';

const BEATS_PER_BAR = 4;
const STEPS_PER_BEAT = 4;
/** Long enough that a cut in the middle of a sound does not tick. */
const CUT_FADE_BEATS = 0.01;
export const MIN_CLIP_BEATS = 1 / 64;
const SAME = 1e-6;

type Note = { id?: string; step: number; length: number; [key: string]: unknown };

export interface ClipTrack {
  id: string;
  name: string;
  notes?: any[];
  audioUrl?: string;
  payload?: unknown;
  clips?: ArrangementClip[];
  startBar?: number;
  lengthBars?: number;
}

export interface TrackEdit { clips: ArrangementClip[]; notes?: any[]; audioUrl?: string }

/** A clip with its notes counted from the clip's own start. */
export interface Piece { clip: ArrangementClip; notes: Note[] }

export const trackAudioUrl = (t: ClipTrack): string | undefined =>
  t.audioUrl || (t.payload as { audioUrl?: string } | undefined)?.audioUrl || undefined;

const newId = () => crypto.randomUUID();
const noteStart = (n: Note) => (n.step ?? 0) / STEPS_PER_BEAT;
const noteEnd = (n: Note) => ((n.step ?? 0) + (n.length ?? 1)) / STEPS_PER_BEAT;
const barFloor = (beat: number) => Math.floor(beat / BEATS_PER_BAR + SAME) * BEATS_PER_BAR;
const barCeil = (beat: number) => Math.ceil(beat / BEATS_PER_BAR - SAME) * BEATS_PER_BAR;

export interface ClipTime {
  /** The tempo now. */
  bpm?: number;
  /** The recording's real length, when the track does not know it. */
  audioBeats?: number;
}

/**
 * A recording does not speed up with the tempo, so a cut made at another tempo
 * keeps its place in the recording and its length in seconds; its start keeps
 * its place in the song.
 */
function atTempo(clip: ArrangementClip, bpm: number | undefined): ArrangementClip {
  if (!bpm || !clip.bpm || clip.bpm === bpm || clip.type !== 'audio') return clip;
  const k = bpm / clip.bpm;
  return {
    ...clip, bpm,
    endBeat: clip.startBeat + (clip.endBeat - clip.startBeat) * k,
    offsetBeat: clip.offsetBeat * k, fadeInBeats: clip.fadeInBeats * k, fadeOutBeats: clip.fadeOutBeats * k,
  };
}

/** Does another clip still sound as this one fades in? */
const crossfadeInto = (clips: ArrangementClip[], id: string) => {
  const clip = clips.find((c) => c.id === id);
  return !!clip && clips.some((c) => c.id !== id && c.startBeat < clip.startBeat && c.endBeat > clip.startBeat + SAME);
};

export function clipsOf(track: ClipTrack, { bpm, audioBeats }: ClipTime = {}): ArrangementClip[] {
  const audioUrl = trackAudioUrl(track);
  if (audioUrl) {
    const own = track.clips?.filter((c) => c.type === 'audio' && c.audioUrl) ?? [];
    if (own.length) {
      const now = own.map((c) => atTempo(c, bpm)).sort((a, b) => a.startBeat - b.startBeat);
      if (now.every((c) => own.includes(c))) return now;
      // Pieces that grew stop where the next one starts, or where its crossfade ends.
      const until = (next: ArrangementClip) => next.startBeat + (crossfadeInto(track.clips!, next.id) ? next.fadeInBeats : 0);
      return softEdges(now.map((c, i) => (now[i + 1] ? { ...c, endBeat: Math.min(c.endBeat, until(now[i + 1])) } : c))
        .filter((c) => c.endBeat - c.startBeat > SAME));
    }
    const startBeat = (track.startBar ?? 0) * BEATS_PER_BAR;
    return [createArrangementClip({
      id: `track-audio-${track.id}`, name: track.name, type: 'audio', audioUrl,
      startBeat, endBeat: startBeat + (audioBeats ?? (track.lengthBars ?? 4) * BEATS_PER_BAR),
    })];
  }

  const notes = (track.notes ?? []) as Note[];
  const own = (track.clips ?? []).filter((c) => c.type !== 'audio').sort((a, b) => a.startBeat - b.startBeat);
  if (!own.length) {
    const last = notes.reduce((end, n) => Math.max(end, noteEnd(n)), 0);
    return [createArrangementClip({
      id: `track-notes-${track.id}`, name: track.name, type: 'midi',
      startBeat: 0, endBeat: Math.max((track.lengthBars ?? 4) * BEATS_PER_BAR, barCeil(last)),
    })];
  }
  // Notes written in the piano roll since, where no clip is: they get one.
  const clips = [...own];
  const stray = notes.filter((n) => !own.some((c) => noteStart(n) >= c.startBeat - SAME && noteStart(n) < c.endBeat - SAME));
  const gaps = [{ from: 0, to: own[0].startBeat }, ...own.map((c, i) => ({ from: c.endBeat, to: own[i + 1]?.startBeat ?? Infinity }))];
  gaps.forEach(({ from, to }, i) => {
    const inGap = stray.filter((n) => noteStart(n) >= from - SAME && noteStart(n) < to - SAME);
    if (!inGap.length) return;
    clips.push(createArrangementClip({
      id: `track-notes-${track.id}-${i}`, name: track.name, type: 'midi',
      startBeat: Math.max(from, barFloor(Math.min(...inGap.map(noteStart)))),
      endBeat: Math.min(to, barCeil(Math.max(...inGap.map(noteEnd)))),
    }));
  });
  return clips.sort((a, b) => a.startBeat - b.startBeat);
}

export function piecesOf(track: ClipTrack, time?: ClipTime): Piece[] {
  const clips = clipsOf(track, time);
  if (trackAudioUrl(track)) return clips.map((clip) => ({ clip, notes: [] }));
  const taken = new Set<Note>();
  return clips.map((clip) => {
    const notes = ((track.notes ?? []) as Note[]).filter((n) =>
      !taken.has(n) && noteStart(n) >= clip.startBeat - SAME && noteStart(n) < clip.endBeat - SAME);
    notes.forEach((n) => taken.add(n));
    return { clip, notes: notes.map((n) => ({ ...n, step: (n.step ?? 0) - clip.startBeat * STEPS_PER_BEAT })) };
  });
}

const copyOf = (piece: Piece, startBeat: number): Piece => ({
  clip: { ...piece.clip, id: newId(), startBeat, endBeat: startBeat + piece.clip.endBeat - piece.clip.startBeat },
  notes: piece.notes.map((n) => ({ ...n, id: newId() })),
});

/** The part of a piece between two beats of the timeline. */
function slice(piece: Piece, from: number, to: number, id: string): Piece {
  const { clip } = piece;
  const skipped = (from - clip.startBeat) * STEPS_PER_BEAT;
  return {
    clip: {
      ...clip, id, startBeat: from, endBeat: to, offsetBeat: clip.offsetBeat + from - clip.startBeat,
      // A fade belongs to the end it was drawn on.
      fadeInBeats: from > clip.startBeat + SAME ? 0 : Math.min(clip.fadeInBeats, to - from),
      fadeOutBeats: to < clip.endBeat - SAME ? 0 : Math.min(clip.fadeOutBeats, to - from),
    },
    notes: piece.notes
      .filter((n) => n.step >= skipped - SAME * STEPS_PER_BEAT && n.step < (to - clip.startBeat - SAME) * STEPS_PER_BEAT)
      .map((n) => ({ ...n, step: Math.max(0, n.step - skipped) })),
  };
}

/** Empties a stretch of the timeline; a note ringing into it stops there. */
function clear(pieces: Piece[], from: number, to: number): Piece[] {
  return pieces.flatMap((piece) => {
    const { startBeat, endBeat, id } = piece.clip;
    const left = startBeat < from - SAME ? (endBeat > from + SAME ? slice(piece, startBeat, from, id) : piece) : null;
    const right = endBeat > to + SAME ? (startBeat < to - SAME ? slice(piece, to, endBeat, left ? newId() : id) : piece) : null;
    if (left) {
      left.notes = left.notes.map((n) => {
        const end = startBeat + noteEnd(n);
        return end > from + SAME && startBeat + noteStart(n) < from ? { ...n, length: (from - startBeat) * STEPS_PER_BEAT - n.step } : n;
      });
    }
    return [left, right].filter((p): p is Piece => p !== null);
  });
}

/** Two pieces that still play as one recording, straight through. */
const joined = (a: ArrangementClip | undefined, b: ArrangementClip | undefined) => !!a && !!b
  && a.audioUrl === b.audioUrl
  && Math.abs(a.endBeat - b.startBeat) < SAME
  && Math.abs(a.offsetBeat + a.endBeat - a.startBeat - b.offsetBeat) < SAME;

/** A hair of fade on each edge that lands mid-sound, and none where two pieces still play straight through. */
function softEdges(clips: ArrangementClip[]): ArrangementClip[] {
  const fade = (own: number, needed: boolean) => (own > CUT_FADE_BEATS ? own : needed ? CUT_FADE_BEATS : 0);
  return clips.map((c, i) => ({
    ...c,
    fadeInBeats: fade(c.fadeInBeats, c.offsetBeat > SAME && !joined(clips[i - 1], c)),
    fadeOutBeats: fade(c.fadeOutBeats, !joined(c, clips[i + 1])),
  }));
}

function commit(track: ClipTrack, pieces: Piece[], bpm?: number): TrackEdit {
  const sorted = [...pieces].sort((a, b) => a.clip.startBeat - b.clip.startBeat);
  if (trackAudioUrl(track)) {
    const clips = softEdges(sorted.map((p) => p.clip));
    return {
      clips: bpm ? clips.map((c) => ({ ...c, bpm })) : clips,
      // The last piece of a recording deleted: the track is empty, not back to the whole recording.
      ...(clips.length ? {} : { audioUrl: '' }),
    };
  }
  return {
    clips: sorted.map((p) => p.clip),
    notes: sorted.flatMap(({ clip, notes }) => notes.map((n) => ({ ...n, step: n.step + clip.startBeat * STEPS_PER_BEAT }))),
  };
}

type Edit = (pieces: Piece[], piece: Piece) => Piece[] | null;
function edit(track: ClipTrack, clipId: string, time: ClipTime | undefined, change: Edit): TrackEdit | null {
  const pieces = piecesOf(track, time);
  const piece = pieces.find((p) => p.clip.id === clipId);
  const next = piece && change(pieces, piece);
  return next ? commit(track, next, time?.bpm) : null;
}

/** Null when the beat is not inside the clip. */
export function splitClip(track: ClipTrack, clipId: string, beat: number, time?: ClipTime): TrackEdit | null {
  return edit(track, clipId, time, (pieces, piece) => {
    const { startBeat, endBeat } = piece.clip;
    if (beat < startBeat + MIN_CLIP_BEATS || beat > endBeat - MIN_CLIP_BEATS) return null;
    return pieces.flatMap((p) => (p === piece ? [slice(p, startBeat, beat, clipId), slice(p, beat, endBeat, newId())] : [p]));
  });
}

export function deleteClip(track: ClipTrack, clipId: string, time?: ClipTime): TrackEdit | null {
  return edit(track, clipId, time, (pieces, piece) =>
    clear(pieces.filter((p) => p !== piece), piece.clip.startBeat, piece.clip.endBeat));
}

/** What it lands on makes way for it, as in any DAW. */
function place(pieces: Piece[], piece: Piece): Piece[] {
  return [...clear(pieces, piece.clip.startBeat, piece.clip.endBeat), piece];
}

export function moveClip(track: ClipTrack, clipId: string, startBeat: number, time?: ClipTime): TrackEdit | null {
  return edit(track, clipId, time, (pieces, piece) => {
    const start = Math.max(0, startBeat);
    const moved = { ...piece, clip: { ...piece.clip, startBeat: start, endBeat: start + piece.clip.endBeat - piece.clip.startBeat } };
    return place(pieces.filter((p) => p !== piece), moved);
  });
}

/** Drags the right edge. Audio past a shortened edge comes back when it is pulled out again; notes do not. */
export function resizeClip(track: ClipTrack, clipId: string, endBeat: number, time?: ClipTime): TrackEdit | null {
  return edit(track, clipId, time, (pieces, piece) => {
    const end = Math.max(piece.clip.startBeat + MIN_CLIP_BEATS, endBeat);
    const others = pieces.filter((p) => p !== piece);
    if (end < piece.clip.endBeat) return [...others, ...clear([piece], end, piece.clip.endBeat)];
    return place(others, { ...piece, clip: { ...piece.clip, endBeat: end } });
  });
}

/** Drags the left edge. What stays keeps its place in the song. */
export function trimClipStart(track: ClipTrack, clipId: string, startBeat: number, time?: ClipTime): TrackEdit | null {
  return edit(track, clipId, time, (pieces, piece) => {
    const { clip } = piece;
    const earliest = clip.type === 'audio' ? Math.max(0, clip.startBeat - clip.offsetBeat) : 0;
    const start = Math.min(clip.endBeat - MIN_CLIP_BEATS, Math.max(earliest, startBeat));
    const others = pieces.filter((p) => p !== piece);
    if (start >= clip.startBeat) return [...others, slice(piece, start, clip.endBeat, clip.id)];
    const back = clip.startBeat - start;
    return place(others, {
      clip: { ...clip, startBeat: start, offsetBeat: clip.offsetBeat - back },
      notes: piece.notes.map((n) => ({ ...n, step: n.step + back * STEPS_PER_BEAT })),
    });
  });
}

/** Fades are for recordings: each note already has its own shape. */
export function fadeClip(
  track: ClipTrack, clipId: string, fades: { fadeInBeats?: number; fadeOutBeats?: number }, time?: ClipTime,
): TrackEdit | null {
  return edit(track, clipId, time, (pieces, piece) => {
    if (piece.clip.type !== 'audio') return null;
    const clip = { ...piece.clip, ...clampFades(piece.clip, fades) };
    return pieces.map((p) => (p === piece ? { ...p, clip } : p));
  });
}

/** Long enough to hide a join, short enough not to double a word. */
const CROSSFADE_BEATS = 0.25;

/**
 * Melts a recording into the one right after it: they overlap, one fading out
 * as the other fades in. Needs spare sound past at least one of the two edges.
 * @param recordedBeats how long the clip's whole recording is.
 */
export function crossfadeClip(track: ClipTrack, clipId: string, recordedBeats: number, time?: ClipTime): TrackEdit | null {
  return edit(track, clipId, time, (pieces, piece) => {
    const a = piece.clip;
    const next = pieces.find((p) => p !== piece && Math.abs(p.clip.startBeat - a.endBeat) < 1e-3);
    if (!next || a.type !== 'audio' || a.loop || next.clip.loop || joined(a, next.clip)) return null;
    const b = next.clip;
    const lengthA = a.endBeat - a.startBeat;
    const lengthB = b.endBeat - b.startBeat;
    const wanted = Math.min(CROSSFADE_BEATS, lengthA / 2, lengthB / 2);
    const spareA = Math.max(0, recordedBeats - a.offsetBeat - lengthA);
    const early = Math.min(b.offsetBeat, Math.max(wanted / 2, wanted - spareA));
    const late = Math.min(spareA, wanted - early);
    const overlap = early + late;
    if (overlap < MIN_CLIP_BEATS) return null;
    return pieces.map((p) => {
      if (p === piece) return { ...p, clip: { ...a, endBeat: a.endBeat + late, fadeOutBeats: overlap } };
      if (p === next) return { ...p, clip: { ...b, startBeat: b.startBeat - early, offsetBeat: b.offsetBeat - early, fadeInBeats: overlap } };
      return p;
    });
  });
}

/** The fade being drawn stops where the other one begins. */
export function clampFades(clip: ArrangementClip, fades: { fadeInBeats?: number; fadeOutBeats?: number }) {
  const length = clip.endBeat - clip.startBeat;
  const fit = (beats: number, other: number) => Math.max(0, Math.min(beats, length - other));
  return {
    fadeInBeats: fades.fadeInBeats === undefined ? clip.fadeInBeats : fit(fades.fadeInBeats, clip.fadeOutBeats),
    fadeOutBeats: fades.fadeOutBeats === undefined ? clip.fadeOutBeats : fit(fades.fadeOutBeats, clip.fadeInBeats),
  };
}

export function pasteClip(track: ClipTrack, copied: Piece, startBeat: number, time?: ClipTime): TrackEdit | null {
  if ((copied.clip.type === 'audio') !== !!trackAudioUrl(track)) return null;
  const piece = { ...copied, clip: atTempo(copied.clip, time?.bpm) };
  return commit(track, place(piecesOf(track, time), copyOf(piece, Math.max(0, startBeat))), time?.bpm);
}

export function addEmptyClip(track: ClipTrack, startBeat: number, beats: number): TrackEdit | null {
  if (trackAudioUrl(track)) return null;
  const clip = createArrangementClip({ name: track.name, type: 'midi', startBeat, endBeat: startBeat + beats });
  const pieces = piecesOf(track);
  if (pieces.some((p) => p.clip.startBeat < clip.endBeat && p.clip.endBeat > clip.startBeat)) return null;
  return commit(track, [...pieces, { clip, notes: [] }]);
}

const shifted = (piece: Piece, beats: number): Piece => ({
  ...piece, clip: { ...piece.clip, startBeat: piece.clip.startBeat + beats, endBeat: piece.clip.endBeat + beats },
});

const hasContent = (track: ClipTrack) => !!(trackAudioUrl(track) || track.notes?.length || track.clips?.length);

/** Opens a gap in the track: what was after `beat` plays `beats` later. */
export function insertTime(track: ClipTrack, beat: number, beats: number, time?: ClipTime): TrackEdit | null {
  if (!hasContent(track) || beats <= 0) return null;
  const pieces = clear(piecesOf(track, time), beat, beat);
  return commit(track, pieces.map((p) => (p.clip.startBeat >= beat - SAME ? shifted(p, beats) : p)), time?.bpm);
}

/** Cuts a stretch out of the track and closes the gap. */
export function deleteTime(track: ClipTrack, beat: number, beats: number, time?: ClipTime): TrackEdit | null {
  if (!hasContent(track) || beats <= 0) return null;
  const pieces = clear(piecesOf(track, time), beat, beat + beats);
  return commit(track, pieces.map((p) => (p.clip.startBeat >= beat + beats - SAME ? shifted(p, -beats) : p)), time?.bpm);
}

/** Plays a stretch of the track twice in a row; what followed it moves along. */
export function duplicateTime(track: ClipTrack, beat: number, beats: number, time?: ClipTime): TrackEdit | null {
  if (!hasContent(track) || beats <= 0) return null;
  const end = beat + beats;
  const pieces = piecesOf(track, time);
  const copies = clear(clear(pieces, 0, beat), end, Infinity).map((p) => copyOf(p, p.clip.startBeat + beats));
  const moved = clear(pieces, end, end).map((p) => (p.clip.startBeat >= end - SAME ? shifted(p, beats) : p));
  return commit(track, [...moved, ...copies], time?.bpm);
}

/** The finest grid you can still aim at: bars far out, 64ths of a beat close in. */
export function snapBeatsFor(pxPerBeat: number): number {
  return [1 / 64, 1 / 16, 1 / 4, 1].find((beats) => beats * pxPerBeat >= MIN_LINE_PX) ?? BEATS_PER_BAR;
}
const MIN_LINE_PX = 10;

/** Grid sizes someone can hold on to, in beats. Auto follows the zoom. */
export const GRID_SIZES = { auto: 0, '1 bar': 4, '1/2': 2, '1/4': 1, '1/8': 1 / 2, '1/16': 1 / 4, '1/32': 1 / 8 } as const;
export interface Grid { size: keyof typeof GRID_SIZES; triplet: boolean }
export const DEFAULT_GRID: Grid = { size: 'auto', triplet: false };

export function readGrid(saved: unknown): Grid {
  const g = (saved ?? {}) as Partial<Grid>;
  return { size: Object.keys(GRID_SIZES).includes(g.size as string) ? g.size! : 'auto', triplet: g.triplet === true };
}

/** What things snap to. A triplet fits three in the time of two; a bar has none. */
export function gridBeatsFor(grid: Grid, pxPerBeat: number): number {
  const beats = GRID_SIZES[grid.size] || snapBeatsFor(pxPerBeat);
  return grid.triplet && beats < BEATS_PER_BAR ? (beats * 2) / 3 : beats;
}

/** The lines to draw for it: thinned until they can be told apart, and always landing on the bar. */
export function gridLineBeats(gridBeats: number, pxPerBeat: number): number {
  let beats = gridBeats;
  while (beats * pxPerBeat < MIN_LINE_PX && beats < BEATS_PER_BAR) {
    beats = onGrid(BEATS_PER_BAR, beats * 2) ? beats * 2 : BEATS_PER_BAR;
  }
  return beats;
}

/** Is this beat on a line of that grid? Triplets never divide evenly in binary. */
export const onGrid = (beat: number, every: number): boolean => Math.abs(beat / every - Math.round(beat / every)) < 1e-6;
