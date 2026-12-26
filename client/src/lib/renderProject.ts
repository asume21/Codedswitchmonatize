/**
 * Renders the MIX project to audio, faster than real time.
 *
 * planProject() decides what sounds when, by the same rules as pressing Play in
 * MIX: notes repeat with the piano roll's grid for as long as an audio track is
 * still going, audio tracks play once at their bar, muted tracks are silent.
 * The sounds come from voiceForNote(), the same samples MIX plays.
 */
import * as Tone from 'tone';
import type { StudioTrack } from '@/hooks/useTracks';
import { arrangementScheduler } from './arrangementScheduler';
import type { NoteVoice } from './editorInstrumentPlayer';
import { pianoRollScheduler } from './pianoRollScheduler';
import { readSlide, type NoteSlide } from '@/organism/performance/noteSound';
import type { ArrangementClip } from '@/types/studioTracks';
import { clipsOf, trackAudioUrl } from './trackClips';

const SAMPLE_RATE = 48000;
/** Room for the last note to ring out. */
const TAIL_SEC = 2;
/** A take that runs a hair past the loop does not start the beat over. */
const LOOP_SLACK_BEATS = 2;
/** Longer than this is a stray clip, not a song; it would exhaust the browser's memory. */
export const MAX_RENDER_SEC = 20 * 60;

export interface PlannedNote {
  trackId: string;
  note: string;
  octave: number;
  instrument: string;
  /** 0-1: track volume times how hard the note was played. */
  level: number;
  startSec: number;
  durationSec: number;
  slide?: NoteSlide;
  /** The drums the beat was made with. */
  kit?: unknown;
}

export interface PlannedClip {
  trackId: string;
  trackName: string;
  clip: ArrangementClip;
}

export interface ProjectPlan {
  bpm: number;
  durationSec: number;
  notes: PlannedNote[];
  clips: PlannedClip[];
  pan: Record<string, number>;
  /** Tracks that make a sound, in project order. */
  trackIds: string[];
}

/** Solo is for the whole project: one soloed track silences every other, notes or audio. */
export function audibleTracks<T extends { muted?: boolean; solo?: boolean }>(tracks: T[]): T[] {
  const solo = tracks.some((t) => t.solo && !t.muted);
  return tracks.filter((t) => !t.muted && (!solo || t.solo));
}

/** How many 16ths the notes repeat over: whole bars, and never fewer than chosen in the piano roll. */
export function gridStepsFor(tracks: { notes?: any[] }[], chosen: number): number {
  let end = 0;
  for (const t of tracks) for (const n of t.notes ?? []) end = Math.max(end, Math.ceil((n.step ?? 0) + (n.length ?? 1)));
  return Math.max(Math.ceil(end / 16) * 16, chosen, 16);
}

/** The audio an audio track plays. MIX's Play registers exactly these. */
export function audioClipsOf(track: StudioTrack, bpm: number, seconds?: number): ArrangementClip[] {
  if (!trackAudioUrl(track)) return [];
  const audioBeats = seconds === undefined ? undefined : (seconds * bpm) / 60;
  return clipsOf(track, { bpm, audioBeats }).map((c) => ({ ...c, gain: c.gain * (track.volume ?? 0.8) }));
}

export function planProject(
  tracks: StudioTrack[],
  bpm: number,
  gridSteps: number,
  /** Real length of audio whose length in bars was never recorded. */
  audioSeconds: Record<string, number> = {},
): ProjectPlan {
  const beatSec = 60 / bpm;
  const stepSec = beatSec / 4;
  const audible = audibleTracks(tracks);

  const clips = audible
    .filter((t) => trackAudioUrl(t))
    .flatMap((t) => {
      const seconds = t.data?.lengthUnknown ? audioSeconds[trackAudioUrl(t)!] : undefined;
      return audioClipsOf(t, bpm, seconds)
        .map((clip): PlannedClip => ({ trackId: t.id, trackName: t.name, clip }));
    });

  const noteTracks = audible.filter((t) => t.notes?.length);
  let lastStep = 0;
  for (const t of noteTracks) for (const n of t.notes) lastStep = Math.max(lastStep, Math.ceil((n.step ?? 0) + (n.length ?? 1)));
  const gridBeats = Math.max(Math.ceil(lastStep / 16) * 16, gridSteps, 16) / 4;
  let clipsEnd = 0;
  for (const { clip } of clips) clipsEnd = Math.max(clipsEnd, clip.endBeat);
  const passes = lastStep === 0 ? 0 : Math.max(1, Math.ceil((clipsEnd - LOOP_SLACK_BEATS) / gridBeats));

  const notes: PlannedNote[] = [];
  let endSec = clipsEnd * beatSec;
  for (let pass = 0; pass < passes && pass * gridBeats * beatSec < MAX_RENDER_SEC; pass++) {
    const passSec = pass === 0 ? 0 : pass * gridBeats * beatSec;
    for (const t of noteTracks) {
      const volume = typeof t.volume === 'number' ? (t.volume <= 1 ? t.volume : t.volume / 100) : 0.8;
      for (const n of t.notes) {
        const startSec = passSec + (n.step ?? 0) * stepSec;
        const durationSec = (n.length ?? 1) * stepSec;
        endSec = Math.max(endSec, startSec + durationSec);
        const slide = readSlide((n as { slide?: unknown }).slide);
        notes.push({
          trackId: t.id, note: n.note ?? 'C', octave: n.octave ?? 4, instrument: t.instrument || 'piano',
          level: volume * ((n.velocity ?? 100) / 100), startSec, durationSec,
          ...(slide ? { slide } : {}),
          ...(t.data?.kit ? { kit: t.data.kit } : {}),
        });
      }
    }
  }
  notes.sort((a, b) => a.startSec - b.startSec);

  const sounding = new Set([...notes.map((n) => n.trackId), ...clips.map((c) => c.trackId)]);
  const kept = audible.filter((t) => sounding.has(t.id));
  return {
    bpm,
    durationSec: endSec + TAIL_SEC,
    notes,
    clips,
    pan: Object.fromEntries(kept.map((t) => [t.id, t.pan ?? 0])),
    trackIds: kept.map((t) => t.id),
  };
}

export async function planCurrentProject(tracks: StudioTrack[], bpm: number): Promise<ProjectPlan> {
  const audioSeconds: Record<string, number> = {};
  await Promise.all(tracks.map(async (t) => {
    const url = trackAudioUrl(t);
    if (!url || t.muted || !t.data?.lengthUnknown) return;
    const buffer = await arrangementScheduler.loadAudioBuffer(url);
    if (buffer) audioSeconds[url] = buffer.duration;
  }));
  const plan = planProject(tracks, bpm, pianoRollScheduler.patternSteps, audioSeconds);
  if (plan.durationSec > MAX_RENDER_SEC) {
    throw new Error(`The project is over ${MAX_RENDER_SEC / 60} minutes long. Check for a clip placed far to the right.`);
  }
  return plan;
}

export interface ProjectRender {
  buffer: AudioBuffer;
  /** Names of sounds that could not be loaded, so the caller can say so. */
  missing: string[];
}

/** Render the whole plan, or only one of its tracks (same length, same levels). */
export async function renderPlan(plan: ProjectPlan, onlyTrack?: string): Promise<ProjectRender> {
  const wanted = (id: string) => onlyTrack === undefined || id === onlyTrack;
  const notes = plan.notes.filter((n) => wanted(n.trackId));
  const clips = plan.clips.filter((c) => wanted(c.trackId));
  const missing = new Set<string>();

  // Load everything first: an offline render does not wait for a late sample.
  const recordings = await Promise.all(clips.map((c) => arrangementScheduler.loadAudioBuffer(c.clip.audioUrl!)));
  // Imported here because it switches the audio engine on; planning a project must not.
  const { voiceForNote } = await import('./editorInstrumentPlayer');
  const voices: Array<NoteVoice | null> = [];
  for (const n of notes) voices.push(await voiceForNote(n, n.instrument, n.level, n.kit));

  const context = new Tone.OfflineContext(2, plan.durationSec, SAMPLE_RATE);
  const nodes: Array<{ dispose(): unknown }> = [];
  const outputs = new Map<string, Tone.ToneAudioNode>();
  const outputFor = (trackId: string): Tone.ToneAudioNode => {
    let out = outputs.get(trackId);
    if (!out) {
      const pan = plan.pan[trackId] ?? 0;
      // A centred panner still turns mono sounds down 3 dB, so only pan when asked.
      out = pan === 0 ? new Tone.Gain({ context, gain: 1 }) : new Tone.Panner({ context, pan, channelCount: 2 });
      out.connect(context.destination);
      outputs.set(trackId, out);
      nodes.push(out);
    }
    return out;
  };

  const beatSec = 60 / plan.bpm;
  clips.forEach(({ trackId, trackName, clip }, i) => {
    const buffer = recordings[i];
    if (!buffer) { missing.add(trackName); return; }
    const start = Math.max(0, clip.startBeat * beatSec);
    const length = (clip.endBeat - clip.startBeat) * beatSec;
    const offset = clip.offsetBeat * beatSec;
    if (length <= 0 || (!clip.loop && offset >= buffer.duration)) return;
    const level = new Tone.Gain({ context, gain: clip.gain }).connect(outputFor(trackId));
    if (clip.fadeInBeats > 0) {
      level.gain.setValueAtTime(0, start);
      level.gain.linearRampToValueAtTime(clip.gain, start + clip.fadeInBeats * beatSec);
    }
    if (clip.fadeOutBeats > 0) {
      level.gain.setValueAtTime(clip.gain, Math.max(start, start + length - clip.fadeOutBeats * beatSec));
      level.gain.linearRampToValueAtTime(0, start + length);
    }
    const source = new Tone.ToneBufferSource({
      context, url: buffer, loop: clip.loop,
      ...(clip.loop ? { loopStart: offset, loopEnd: (clip.loopEndBeat - clip.startBeat + clip.offsetBeat) * beatSec } : {}),
    }).connect(level);
    source.start(start, offset, clip.loop ? length : Math.min(length, buffer.duration - offset));
    nodes.push(source, level);
  });

  // One 808 rings at a time, whichever track it is on.
  let ringing: { choke: Tone.Gain; source: Tone.ToneBufferSource; rate: number; startSec: number; endSec: number } | null = null;
  const slideRate = (source: Tone.ToneBufferSource, from: number, to: number, at: number, sec: number) => {
    source.playbackRate.setValueAtTime(from, at);
    source.playbackRate.exponentialRampToValueAtTime(to, at + sec);
  };
  notes.forEach((n, i) => {
    const voice = voices[i];
    if (!voice) { missing.add(n.instrument); return; }
    let out = outputFor(n.trackId);
    const endSec = n.startSec + n.durationSec;
    const held = voice.mono && ringing && ringing.startSec < n.startSec ? ringing : null;
    const slideFrom = held && n.slide && held.endSec >= n.startSec - 0.03 ? held : null;
    if (slideFrom && !n.slide!.strike) {
      // Same as the band's 808: no new hit, the ringing one bends to this pitch.
      slideRate(slideFrom.source, slideFrom.rate, voice.rate, n.startSec, n.slide!.sec);
      slideFrom.rate = voice.rate;
      slideFrom.endSec = Math.max(slideFrom.endSec, endSec);
      slideFrom.source.stop(slideFrom.endSec);
      return;
    }
    let choke: Tone.Gain | undefined;
    if (voice.mono) {
      if (held) {
        held.choke.gain.setValueAtTime(1, n.startSec);
        held.choke.gain.linearRampToValueAtTime(0, n.startSec + 0.02);
      }
      choke = new Tone.Gain({ context, gain: 1 }).connect(out);
      nodes.push(choke);
      out = choke;
    }
    for (const sound of voice.layer ? [voice, voice.layer] : [voice]) {
      const source = new Tone.ToneBufferSource({
        context, url: sound.buffer, playbackRate: sound.rate, curve: sound.oneShot ? 'linear' : 'exponential',
        fadeIn: sound.fadeIn, fadeOut: sound.fadeOut,
      }).connect(out);
      source.start(n.startSec, 0, undefined, sound.gain);
      if (!sound.oneShot) source.stop(endSec);
      else if (sound.maxSec !== undefined) source.stop(n.startSec + sound.maxSec);
      nodes.push(source);
      if (choke) {
        if (slideFrom) slideRate(source, slideFrom.rate, sound.rate, n.startSec, n.slide!.sec);
        ringing = { choke, source, rate: sound.rate, startSec: n.startSec, endSec };
      }
    }
  });

  try {
    const rendered = await context.render();
    return { buffer: rendered.get()!, missing: [...missing] };
  } finally {
    nodes.forEach((node) => { try { node.dispose(); } catch { /* already ended */ } });
    context.dispose();
  }
}

/** The gain that puts the loudest moment just under full scale, up or down. */
export function gainToPeak(buffer: AudioBuffer, target = 0.95): number {
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  }
  return peak > 0 ? target / peak : 1;
}

export function applyGain(buffer: AudioBuffer, gain: number): void {
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) data[i] *= gain;
  }
}
