/**
 * What MIX's menus do to a whole track, or to the whole arrangement.
 *
 * Each returns the changed track (or null when there is nothing to do) and
 * leaves applying it to the caller, so every one of them is one undo step.
 */
import type { StudioTrack } from '@/hooks/useTracks';
import type { SectionMarker } from '@/stores/useStudioStore';
import { createArrangementClip, createTrackPayload } from '@/types/studioTracks';
import { arrangementScheduler } from './arrangementScheduler';
import type { AutoPoint } from './mixAutomation';
import { SEND_OFF_DB } from './mixStrip';
import { groupOf } from './trackGroups';
import { planCurrentProject, renderPlan } from './renderProject';
import { audioBufferToWav } from './stemExport';
import { clipsOf, deleteTime, duplicateTime, insertTime, trackAudioUrl, type ClipTime } from './trackClips';
import { uploadAudioBlob } from './uploadAudio';

const BEATS_PER_BAR = 4;
/** Just under full scale, as the song export does. */
const PEAK = 0.95;
/** +18 dB: past that a "quiet recording" is mostly hiss. */
const MAX_GAIN = 8;
const FADE_BEATS = BEATS_PER_BAR;

const durationBeats = (buffer: AudioBuffer, bpm: number) => (buffer.duration * bpm) / 60;

/** Needed before cutting audio whose real length the track does not know. */
export async function clipTimeOf(track: StudioTrack, bpm: number): Promise<ClipTime> {
  const url = trackAudioUrl(track);
  if (!url || !track.data?.lengthUnknown) return { bpm };
  const buffer = await arrangementScheduler.loadAudioBuffer(url);
  return { bpm, ...(buffer ? { audioBeats: durationBeats(buffer, bpm) } : {}) };
}

// ── The whole arrangement ───────────────────────────────────────────────────

export type TimeEdit = 'insert' | 'delete' | 'duplicate';

/** The same edit for things that sit at one point: section markers and automation. */
export function movePoints<T>(points: T[], how: TimeEdit, at: number, length: number, read: (p: T) => number, write: (p: T, to: number) => T): T[] {
  const end = at + length;
  return points.flatMap((p) => {
    const pos = read(p);
    if (how === 'insert') return [pos >= at ? write(p, pos + length) : p];
    if (how === 'delete') return pos < at ? [p] : pos < end ? [] : [write(p, pos - length)];
    if (pos >= end) return [write(p, pos + length)];
    return pos >= at ? [p, { ...write(p, pos + length), id: crypto.randomUUID() }] : [p];
  });
}

export function editTrackTime(track: StudioTrack, how: TimeEdit, beat: number, beats: number, time: ClipTime): StudioTrack | null {
  const edit = { insert: insertTime, delete: deleteTime, duplicate: duplicateTime }[how](track, beat, beats, time);
  if (!edit) return null;
  const automation = track.automation && Object.fromEntries(Object.entries(track.automation).map(([lane, points]) => [
    lane,
    movePoints(points as AutoPoint[], how, beat / BEATS_PER_BAR, beats / BEATS_PER_BAR, (p) => p.bar, (p, bar) => ({ ...p, bar })),
  ]));
  return { ...track, ...edit, ...(automation ? { automation } : {}) };
}

export const editMarkerTime = (markers: SectionMarker[], how: TimeEdit, beat: number, beats: number): SectionMarker[] =>
  movePoints(markers, how, beat, beats, (m) => m.beat, (m, to) => ({ ...m, beat: to }));

/** Markers as a project file has them; ones from before 2026-12-31 were kept in bars. */
export function readMarkers(saved: unknown): SectionMarker[] {
  if (!Array.isArray(saved)) return [];
  return saved.slice(0, 500).flatMap((m): SectionMarker[] => {
    const beat = typeof m?.beat === 'number' ? m.beat : typeof m?.bar === 'number' ? (m.bar - 1) * BEATS_PER_BAR : NaN;
    if (!Number.isFinite(beat) || beat < 0) return [];
    return [{
      id: String(m.id ?? crypto.randomUUID()).slice(0, 80),
      label: String(m.label ?? 'Marker').slice(0, 60),
      beat,
      color: /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : '#06b6d4',
      type: m.type === 'end' ? 'end' : 'section',
      ...(m.fromBeat === true ? { fromBeat: true } : {}),
    }];
  });
}

// ── One track ───────────────────────────────────────────────────────────────

/** A bar of fade at the start or the end of what the track plays. */
export function fadeTrack(track: StudioTrack, end: 'in' | 'out', time: ClipTime): StudioTrack | null {
  if (trackAudioUrl(track)) {
    const clips = clipsOf(track, time);
    if (!clips.length) return null;
    const at = end === 'in' ? 0 : clips.length - 1;
    const c = clips[at];
    const length = c.endBeat - c.startBeat;
    const faded = end === 'in'
      ? { ...c, fadeInBeats: Math.min(FADE_BEATS, length - c.fadeOutBeats) }
      : { ...c, fadeOutBeats: Math.min(FADE_BEATS, length - c.fadeInBeats) };
    return { ...track, clips: clips.map((clip, i) => ({ ...(i === at ? faded : clip), bpm: time.bpm })) };
  }
  // Notes have no edge to fade, so their volume lane does it.
  const notes = track.notes ?? [];
  if (!notes.length) return null;
  const from = Math.floor(Math.min(...notes.map((n) => n.step ?? 0)) / 16);
  const to = Math.ceil(Math.max(...notes.map((n) => (n.step ?? 0) + (n.length ?? 1))) / 16);
  const level = track.volume ?? 0.8;
  const [a, b] = end === 'in' ? [from, from + 1] : [to - 1, to];
  const lane = ((track.automation as Record<string, AutoPoint[]> | undefined)?.volume ?? []).filter((p) => p.bar < a || p.bar > b);
  const point = (bar: number, value: number): AutoPoint => ({ id: crypto.randomUUID(), bar, value });
  const volume = [...lane, point(a, end === 'in' ? 0 : level), point(b, end === 'in' ? level : 0)].sort((x, y) => x.bar - y.bar);
  return { ...track, automation: { ...track.automation, volume } } as StudioTrack;
}

/** Brings the loudest moment of the track to full level, without squashing anything. */
export async function normalizeTrack(track: StudioTrack, bpm: number): Promise<StudioTrack | null> {
  const url = trackAudioUrl(track);
  if (!url) {
    const loudest = Math.max(0, ...(track.notes ?? []).map((n) => n.velocity ?? 100));
    if (!loudest) return null;
    const notes = track.notes.map((n) => ({ ...n, velocity: Math.max(1, Math.round(((n.velocity ?? 100) * 127) / loudest)) }));
    return { ...track, notes };
  }
  const time = await clipTimeOf(track, bpm);
  const clips = clipsOf(track, time);
  let peak = 0;
  for (const c of clips) {
    const buffer = await arrangementScheduler.loadAudioBuffer(c.audioUrl!);
    if (!buffer) throw new Error('Could not load the recording.');
    const perBeat = (buffer.sampleRate * 60) / bpm;
    const from = Math.floor(c.offsetBeat * perBeat);
    const to = Math.min(buffer.length, Math.ceil((c.offsetBeat + c.endBeat - c.startBeat) * perBeat));
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = from; i < to; i++) peak = Math.max(peak, Math.abs(data[i]) * c.gain);
    }
  }
  if (!peak) return null;
  return { ...track, clips: clips.map((c) => ({ ...c, bpm, gain: Math.min(MAX_GAIN, (c.gain * PEAK) / peak) })) };
}

/** Plays the track backwards: a recording's sound, or the order of the notes. */
export async function reverseTrack(track: StudioTrack, bpm: number): Promise<StudioTrack | null> {
  const url = trackAudioUrl(track);
  if (!url) {
    if (!track.notes?.length) return null;
    const end = Math.max(...track.notes.map((n) => (n.step ?? 0) + (n.length || 1)));
    const start = Math.min(...track.notes.map((n) => n.step ?? 0));
    // A slide says how one note leads into the next; backwards it would lead out of the wrong one.
    const notes = track.notes.map(({ slide: _slide, ...n }) => ({ ...n, step: start + end - (n.step ?? 0) - (n.length || 1) }));
    return { ...track, notes };
  }
  const clips = clipsOf(track, await clipTimeOf(track, bpm));
  const backwards = new Map<string, { url: string; beats: number }>();
  for (const source of new Set(clips.map((c) => c.audioUrl!))) {
    const buffer = await arrangementScheduler.loadAudioBuffer(source);
    if (!buffer) throw new Error('Could not load the recording.');
    const flipped = new AudioBuffer({ length: buffer.length, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) flipped.copyToChannel(buffer.getChannelData(ch).slice().reverse(), ch);
    const to = await uploadAudioBlob(audioBufferToWav(flipped), `${track.name}-reversed`);
    arrangementScheduler.setAudioBuffer(to, flipped);
    backwards.set(source, { url: to, beats: durationBeats(buffer, bpm) });
  }
  const audioUrl = backwards.get(url)?.url ?? [...backwards.values()][0]?.url;
  if (!audioUrl) return null;
  return {
    ...track,
    audioUrl,
    clips: clips.map((c) => {
      const to = backwards.get(c.audioUrl!)!;
      return {
        ...c, bpm, audioUrl: to.url, offsetBeat: Math.max(0, to.beats - c.offsetBeat - (c.endBeat - c.startBeat)),
        fadeInBeats: c.fadeOutBeats, fadeOutBeats: c.fadeInBeats,
      };
    }),
  };
}

export const isFrozen = (track: { data?: { unfrozen?: unknown } } | null | undefined): boolean => !!track?.data?.unfrozen;

/** The track as one recording: its instrument, EQ, effects, fader and automation are all in the sound. */
async function rendered(track: StudioTrack, tracks: StudioTrack[], bpm: number): Promise<StudioTrack | null> {
  const plan = await planCurrentProject(
    // On its own terms: a muted track, or one another solo silences, still renders.
    tracks.map((t) => ({ ...t, solo: false, ...(t.id === track.id ? { muted: false } : {}) })), bpm);
  if (!plan.trackIds.includes(track.id)) return null;
  const { buffer, missing } = await renderPlan(plan, track.id);
  if (missing.length) throw new Error(`Could not load: ${missing.join(', ')}`);

  const beatSec = 60 / bpm;
  const lastSec = Math.max(0, ...plan.notes.filter((n) => n.trackId === track.id).map((n) => n.startSec + n.durationSec),
    ...plan.clips.filter((c) => c.trackId === track.id).map((c) => c.clip.endBeat * beatSec));
  // To the bar line, not to the end of the reverb: MIX repeats the beat for as long as the longest recording.
  const bars = Math.max(1, Math.ceil(lastSec / beatSec / BEATS_PER_BAR - 1e-3));
  const audioUrl = await uploadAudioBlob(audioBufferToWav(buffer), track.name);
  arrangementScheduler.setAudioBuffer(audioUrl, buffer);
  return {
    ...track,
    kind: 'audio', type: 'audio', instrument: 'audio', source: 'bounced', bpm,
    notes: [], audioUrl, startBar: 0, lengthBars: bars,
    clips: [createArrangementClip({ name: track.name, type: 'audio', audioUrl, startBeat: 0, endBeat: bars * BEATS_PER_BAR, source: 'bounced', bpm })],
    volume: 1, pan: 0, lowEq: 0, lowMidEq: 0, highMidEq: 0, highEq: 0,
    sendA: SEND_OFF_DB, sendB: SEND_OFF_DB, sendLevels: {}, duck: null, automation: {},
    payload: createTrackPayload({ type: 'audio', audioUrl }),
    data: {},
  };
}

/** A new track holding the sound of this one. */
export async function bounceTrack(track: StudioTrack, tracks: StudioTrack[], bpm: number): Promise<StudioTrack | null> {
  const audio = await rendered(track, tracks, bpm);
  return audio && { ...audio, id: `track-${crypto.randomUUID()}`, name: `${track.name} (Bounced)`, muted: false, solo: false };
}

/** Swaps the track for its sound and keeps the original inside it. */
export async function freezeTrack(track: StudioTrack, tracks: StudioTrack[], bpm: number): Promise<StudioTrack | null> {
  if (isFrozen(track)) return null;
  const audio = await rendered(track, tracks, bpm);
  const group = groupOf(track);
  return audio && { ...audio, data: { unfrozen: track, ...(group ? { group } : {}) } };
}

/** The original back, under the name, mute and solo the track has now. */
export function unfreezeTrack(track: StudioTrack): StudioTrack | null {
  if (!isFrozen(track)) return null;
  const original = track.data.unfrozen as StudioTrack;
  // The group it is in now, which may not be the one it was frozen in.
  const { group: _then, ...data } = original.data ?? {};
  const group = groupOf(track);
  return {
    ...original, id: track.id, name: track.name, muted: track.muted, solo: track.solo, data: group ? { ...data, group } : data,
  };
}

/** Keeps the sound for good and lets the original go. */
export const flattenTrack = (track: StudioTrack): StudioTrack | null => {
  if (!isFrozen(track)) return null;
  const group = groupOf(track);
  return { ...track, data: group ? { group } : {} };
};
