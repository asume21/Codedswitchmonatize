/**
 * "Fix from here": a band take played from a few seconds before the mistake,
 * with your voice recorded again from that spot until you stop. The old take
 * comes back in after that. The result is a new recording; the old one stays.
 *
 * Every time here is a place in the old VOICE recording, in seconds.
 *
 * A plain mic: the new voice is as late as the old one was (same speakers, same
 * mic), so it goes in where it was heard. A mic that hears the beat (his USB
 * mixer): the beat inside the new part has to meet the beat inside the old one,
 * so its delay is measured from the sound.
 */
import type { SavedSession } from '@/features/organism/OrganismContext';
import { getAudioContext, resumeAudioContext } from './audioContext';
import { hearsTheBeat, matchSound, openLiveMic } from './micLeak';
import { audioBufferToWav } from './stemExport';

export const RUN_UP_SECONDS = 4;
/** Shorter than this is a slip of the finger, not a new part. */
const SHORTEST = 0.3;
const FADE = 0.015;
const WINDOW = 32768;
const SAME_SOUND = 0.6;
/** The longest delay matchSound looks for. */
const MOST_DELAY = 0.35;

export interface Piece { frame: number; channels: Float32Array[] }

const loudness = (x: Float32Array) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / (x.length || 1));

/** How many seconds late the beat is inside a mic recording; null when it is not heard there. */
export function beatDelay(
  mic: Float32Array, beat: Float32Array, sampleRate: number,
  /** Where in the beat the mic recording starts, and which part to compare, in samples. */
  micAt = 0, from = 0, to = Infinity,
): number | null {
  const first = Math.max(from, micAt, 0);
  const last = Math.min(to, micAt + mic.length, beat.length) - WINDOW;
  let best = { match: SAME_SOUND, delayMs: -1 };
  // Many places: in the gaps between words the beat is alone.
  for (let i = 0; i < 16 && last >= first; i++) {
    const at = Math.round(first + ((last - first) * i) / 15);
    const played = beat.subarray(at, at + WINDOW);
    if (loudness(played) < 0.005) continue;
    const found = matchSound(mic.subarray(at - micAt, at - micAt + WINDOW), played, sampleRate);
    if (found.match > best.match) best = found;
  }
  return best.delayMs < 0 ? null : best.delayMs / 1000;
}

/** One stretch of sound from the pieces, by their marks: a lost piece is a gap, never a shift. */
export function joinPieces(pieces: Piece[]): { frame: number; channels: Float32Array[] } | null {
  if (!pieces.length) return null;
  const frame = pieces[0].frame;
  const last = pieces[pieces.length - 1];
  const count = Math.max(...pieces.map((p) => p.channels.length));
  const channels = Array.from({ length: count }, (_, c) => {
    const all = new Float32Array(last.frame + last.channels[0].length - frame);
    for (const p of pieces) all.set(p.channels[c] ?? p.channels[0], p.frame - frame);
    return all;
  });
  return { frame, channels };
}

/** `fresh` in place of `old` between two samples, with short fades. `freshAt`: where in the old one it starts. */
export function spliceVoice(
  old: Float32Array[], fresh: Float32Array[], freshAt: number, from: number, to: number, fade: number,
): Float32Array[] {
  const length = old[0].length;
  const start = Math.max(0, from, freshAt);
  const end = Math.min(length, to, freshAt + fresh[0].length);
  return old.map((was, c) => {
    const out = was.slice();
    const now = fresh[c] ?? fresh[0];
    for (let i = start; i < end; i++) {
      const fadeIn = start === 0 ? 1 : (i - start) / fade;
      const fadeOut = end === length ? 1 : (end - i) / fade;
      const mix = Math.min(1, fadeIn, fadeOut);
      out[i] = was[i] * (1 - mix) + now[i - freshAt] * mix;
    }
    return out;
  });
}

const loaded = new WeakMap<AudioContext, Promise<void>>();
function recorderReady(ctx: AudioContext): Promise<void> {
  let ready = loaded.get(ctx);
  if (!ready) {
    ready = ctx.audioWorklet.addModule('/organism/worklets/take-recorder.js');
    ready.catch(() => loaded.delete(ctx)); // offline for a moment: try again next time
    loaded.set(ctx, ready);
  }
  return ready;
}

export interface TakeFix {
  mic: MediaStream;
  /** Seconds until the new part starts; below zero, how long it has been running. */
  startsIn: () => number;
  /** Ends the new part. Resolves `done`. */
  finish: () => void;
  /** Drops it. */
  cancel: () => void;
  /** The fixed take, or null when nothing was replaced. */
  done: Promise<SavedSession | null>;
}

export const canFix = (session?: SavedSession): boolean => Boolean(session?.vocalBlob && session.beatBlob);

export async function startTakeFix(session: SavedSession, at: number): Promise<TakeFix> {
  const ctx = getAudioContext();
  await resumeAudioContext();
  const decode = async (blob: Blob) => ctx.decodeAudioData(await blob.arrayBuffer());
  const [voice, beat] = await Promise.all([decode(session.vocalBlob!), decode(session.beatBlob!), recorderReady(ctx)]);
  if (at > voice.duration - SHORTEST) throw new Error('That is the end of the take. Move the playhead to where the mistake starts.');

  const rate = ctx.sampleRate;
  const mixed = Boolean(session.voiceHasBeat);
  const beatLate = (session.beatDelayMs ?? 0) / 1000;
  /** How much later the beat is in the voice recording than in its own. */
  const inVoice = mixed ? beatDelay(voice.getChannelData(0), beat.getChannelData(0), rate) ?? beatLate + 0.1 : beatLate;

  const mic = await openLiveMic();
  const nodes: AudioNode[] = [];
  const closeAll = () => {
    mic.getTracks().forEach((t) => t.stop());
    nodes.forEach((n) => n.disconnect());
  };
  try {
    await resumeAudioContext(); // Windows can pause the sound while a mic opens
    if (hearsTheBeat(mic) !== mixed) {
      throw new Error(mixed
        ? 'This take has the beat in the voice recording, and this mic does not hear the beat. Pick the mic you recorded it with.'
        : 'This mic hears the beat too, and this take was recorded without it. Pick the mic you recorded it with.');
    }
    const recorder = new AudioWorkletNode(ctx, 'take-recorder');
    const pieces: Piece[] = [];
    let heardUntil = 0;
    recorder.port.onmessage = ({ data }: MessageEvent<Piece>) => {
      pieces.push(data);
      heardUntil = (data.frame + data.channels[0].length) / rate;
    };
    const source = ctx.createMediaStreamSource(mic);
    source.connect(recorder);
    recorder.connect(ctx.destination); // silent, but it only runs when connected
    nodes.push(source, recorder);

    const playFrom = Math.max(0, at - RUN_UP_SECONDS);
    const began = ctx.currentTime + 0.3;
    const newPartAt = began + at - playFrom;
    const endsAt = began + voice.duration - playFrom;
    const play = (buffer: AudioBuffer, offset: number, level: number, levelAfter: number) => {
      const sound = ctx.createBufferSource();
      const gain = ctx.createGain();
      sound.buffer = buffer;
      gain.gain.setValueAtTime(level, began);
      gain.gain.setValueAtTime(level, newPartAt);
      gain.gain.linearRampToValueAtTime(levelAfter, newPartAt + FADE);
      sound.connect(gain).connect(ctx.destination);
      sound.start(began + Math.max(0, -offset), Math.max(0, offset));
      nodes.push(sound, gain);
      return sound;
    };
    const stretch = (b: AudioBuffer) => b.getChannelData(0).subarray(Math.floor(playFrom * rate), Math.ceil(Math.max(at, playFrom + 1) * rate));
    // A mixer records louder than it plays: bring the run-up down to the beat that follows it.
    const runUp = mixed ? Math.min(1, (loudness(stretch(beat)) || 1) / (loudness(stretch(voice)) || 1)) : 1;
    const sounds = [
      play(voice, playFrom, runUp, 0),
      // In a mixer take the run-up has the beat in it already.
      play(beat, playFrom - inVoice, mixed ? 0 : 1, 1),
    ];

    let settle!: (fixed: SavedSession | null) => void;
    const done = new Promise<SavedSession | null>((resolve) => { settle = resolve; });
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = async (keep: boolean) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      const stopped = Math.min(ctx.currentTime, endsAt);
      const until = playFrom + stopped - began;
      const worthIt = keep && until - at >= SHORTEST;
      if (worthIt) {
        // The last word is still on its way in.
        for (let i = 0; i < 20 && heardUntil < stopped + (mixed ? MOST_DELAY : 0); i++) await new Promise((r) => setTimeout(r, 50));
      }
      recorder.port.postMessage('stop');
      sounds.forEach((s) => s.stop());
      closeAll();
      const fresh = worthIt ? joinPieces(pieces) : null;
      if (!fresh) { settle(null); return; }

      const beganFrame = Math.round(began * rate);
      const place = (seconds: number) => Math.round(seconds * rate);
      const late = !mixed ? 0 : beatDelay(
        fresh.channels[0], beat.getChannelData(0), rate,
        fresh.frame - beganFrame + place(playFrom - inVoice), place(at - inVoice), place(until - inVoice),
      ) ?? inVoice - beatLate;
      const old = Array.from({ length: voice.numberOfChannels }, (_, c) => voice.getChannelData(c));
      const spliced = spliceVoice(
        old, fresh.channels, fresh.frame - beganFrame + place(playFrom - late), place(at),
        stopped === endsAt ? voice.length : place(until), place(FADE),
      );
      const buffer = new AudioBuffer({ length: voice.length, numberOfChannels: spliced.length, sampleRate: voice.sampleRate });
      spliced.forEach((channel, c) => buffer.copyToChannel(channel as Float32Array<ArrayBuffer>, c));
      settle({
        ...session,
        sessionId: `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        createdAt: Date.now(),
        vocalBlob: audioBufferToWav(buffer),
        fixedAtMs: at * 1000,
      });
    };
    const finish = () => { void end(true).catch((err) => { console.error('[takeFix]', err); settle(null); }); };
    timer = setTimeout(finish, (endsAt - ctx.currentTime) * 1000 + 50);
    return { mic, startsIn: () => newPartAt - ctx.currentTime, finish, cancel: () => void end(false), done };
  } catch (err) {
    closeAll();
    throw err;
  }
}
