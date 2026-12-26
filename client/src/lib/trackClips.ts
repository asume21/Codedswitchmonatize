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

/** `audioBeats`: the recording's real length, when the track does not know it. */
export function clipsOf(track: ClipTrack, audioBeats?: number): ArrangementClip[] {
  const audioUrl = trackAudioUrl(track);
  if (audioUrl) {
    const own = track.clips?.filter((c) => c.type === 'audio' && c.audioUrl) ?? [];
    if (own.length) return own;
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

export function piecesOf(track: ClipTrack, audioBeats?: number): Piece[] {
  const clips = clipsOf(track, audioBeats);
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
    clip: { ...clip, id, startBeat: from, endBeat: to, offsetBeat: clip.offsetBeat + from - clip.startBeat },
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

function commit(track: ClipTrack, pieces: Piece[]): TrackEdit {
  const sorted = [...pieces].sort((a, b) => a.clip.startBeat - b.clip.startBeat);
  if (trackAudioUrl(track)) {
    const clips = sorted.map((p) => p.clip);
    const fade = (own: number, needed: boolean) => (own > CUT_FADE_BEATS ? own : needed ? CUT_FADE_BEATS : 0);
    return {
      clips: clips.map((c, i) => ({
        ...c,
        fadeInBeats: fade(c.fadeInBeats, c.offsetBeat > SAME && !joined(clips[i - 1], c)),
        fadeOutBeats: fade(c.fadeOutBeats, !joined(c, clips[i + 1])),
      })),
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
function edit(track: ClipTrack, clipId: string, audioBeats: number | undefined, change: Edit): TrackEdit | null {
  const pieces = piecesOf(track, audioBeats);
  const piece = pieces.find((p) => p.clip.id === clipId);
  const next = piece && change(pieces, piece);
  return next ? commit(track, next) : null;
}

/** Null when the beat is not inside the clip. */
export function splitClip(track: ClipTrack, clipId: string, beat: number, audioBeats?: number): TrackEdit | null {
  return edit(track, clipId, audioBeats, (pieces, piece) => {
    const { startBeat, endBeat } = piece.clip;
    if (beat < startBeat + MIN_CLIP_BEATS || beat > endBeat - MIN_CLIP_BEATS) return null;
    return pieces.flatMap((p) => (p === piece ? [slice(p, startBeat, beat, clipId), slice(p, beat, endBeat, newId())] : [p]));
  });
}

export function deleteClip(track: ClipTrack, clipId: string, audioBeats?: number): TrackEdit | null {
  return edit(track, clipId, audioBeats, (pieces, piece) =>
    clear(pieces.filter((p) => p !== piece), piece.clip.startBeat, piece.clip.endBeat));
}

/** What it lands on makes way for it, as in any DAW. */
function place(pieces: Piece[], piece: Piece): Piece[] {
  return [...clear(pieces, piece.clip.startBeat, piece.clip.endBeat), piece];
}

export function moveClip(track: ClipTrack, clipId: string, startBeat: number, audioBeats?: number): TrackEdit | null {
  return edit(track, clipId, audioBeats, (pieces, piece) => {
    const start = Math.max(0, startBeat);
    const moved = { ...piece, clip: { ...piece.clip, startBeat: start, endBeat: start + piece.clip.endBeat - piece.clip.startBeat } };
    return place(pieces.filter((p) => p !== piece), moved);
  });
}

/** Drags the right edge. Audio past a shortened edge comes back when it is pulled out again; notes do not. */
export function resizeClip(track: ClipTrack, clipId: string, endBeat: number, audioBeats?: number): TrackEdit | null {
  return edit(track, clipId, audioBeats, (pieces, piece) => {
    const end = Math.max(piece.clip.startBeat + MIN_CLIP_BEATS, endBeat);
    const others = pieces.filter((p) => p !== piece);
    if (end < piece.clip.endBeat) return [...others, ...clear([piece], end, piece.clip.endBeat)];
    return place(others, { ...piece, clip: { ...piece.clip, endBeat: end } });
  });
}

export function pasteClip(track: ClipTrack, copied: Piece, startBeat: number, audioBeats?: number): TrackEdit | null {
  if ((copied.clip.type === 'audio') !== !!trackAudioUrl(track)) return null;
  return commit(track, place(piecesOf(track, audioBeats), copyOf(copied, Math.max(0, startBeat))));
}

export function addEmptyClip(track: ClipTrack, startBeat: number, beats: number): TrackEdit | null {
  if (trackAudioUrl(track)) return null;
  const clip = createArrangementClip({ name: track.name, type: 'midi', startBeat, endBeat: startBeat + beats });
  const pieces = piecesOf(track);
  if (pieces.some((p) => p.clip.startBeat < clip.endBeat && p.clip.endBeat > clip.startBeat)) return null;
  return commit(track, [...pieces, { clip, notes: [] }]);
}

/** The finest grid you can still aim at: bars far out, 64ths of a beat close in. */
export function snapBeatsFor(pxPerBeat: number): number {
  return [1 / 64, 1 / 16, 1 / 4, 1].find((beats) => beats * pxPerBeat >= 10) ?? BEATS_PER_BAR;
}
