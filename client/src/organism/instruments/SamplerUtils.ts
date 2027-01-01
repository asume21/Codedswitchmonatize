import * as Tone from 'tone';
import { warnSoundFailed } from '@/lib/soundWarnings';

// Soundfonts are self-hosted under client/public/soundfonts/ so the app stops
// depending on a third-party CDN (gleitz.github.io) at runtime. Only the 20
// samples per instrument the app actually requests are bundled (~11 MB total).
const BASE_URL = '/soundfonts/';

const SELF_HOSTED_INSTRUMENTS = new Set([
  'acoustic_bass',
  'acoustic_grand_piano',
  'acoustic_guitar_nylon',
  'alto_sax',
  'cello',
  'choir_aahs',
  'clarinet',
  'distortion_guitar',
  'electric_bass_finger',
  'electric_guitar_clean',
  'electric_piano_1',
  'flute',
  'french_horn',
  'marimba',
  'oboe',
  'orchestral_harp',
  'sitar',
  'string_ensemble_1',
  'synth_bass_1',
  'trombone',
  'trumpet',
  'vibraphone',
  'violin',
]);

const SAMPLER_FALLBACKS: Record<string, string> = {
  electric_bass_pick: 'electric_bass_finger',
  fretless_bass: 'electric_bass_finger',
  slap_bass_1: 'electric_bass_finger',
  synth_bass_2: 'synth_bass_1',
};

function resolveSelfHostedInstrument(instrumentName: string): string {
  if (SELF_HOSTED_INSTRUMENTS.has(instrumentName)) return instrumentName;
  return SAMPLER_FALLBACKS[instrumentName] || 'acoustic_grand_piano';
}

/** Extended Sampler type with loading state tracking */
export type LoadableSampler = Tone.Sampler & {
  isLoaded: boolean;
  /** It failed to load, or took too long: only now may a plain backup sound play. */
  gaveUp?: boolean;
  loadedPromise: Promise<void>;
  /** Seconds the shortest recording can hold a note. Unset until loaded. */
  ringSec?: number;
};

const END_FADE_SEC = 0.25;
/** Below this (-80 dB) a recording has already ended by itself. */
const SILENCE = 1e-4;

/**
 * Fade the end of a recording to silence, in place, and return the seconds of
 * sound it holds. The bundled soundfont notes stop mid-wave after ~3 s, so a
 * chord held longer ended in a tick (heard 2026-12-25 on the pad's 2-bar holds).
 */
export function softenSampleEnd(channels: Float32Array[], sampleRate: number): number {
  let end = 0;
  for (const data of channels) {
    let i = data.length;
    while (i > end && Math.abs(data[i - 1]) < SILENCE) i--;
    end = Math.max(end, i);
  }
  const fade = Math.min(Math.round(END_FADE_SEC * sampleRate), Math.floor(end / 4));
  for (const data of channels) {
    for (let k = 0; k < fade; k++) data[end - 1 - k] *= Math.sin((k / fade) * (Math.PI / 2));
  }
  return end / sampleRate;
}

/** Waits before each try. After the last one it keeps trying at that pace. */
const RETRY_MS = [0, 1_000, 4_000, 15_000];
/** From this try on, an instrument plays with the recordings it has. */
const SETTLE_TRY = 2;
/** A download that hangs must not leave a part silent. */
const GIVE_UP_MS = 15_000;
/** An hour of trying: by then the page has bigger problems. */
const MAX_TRIES = 240;
/** Spread over the keys, half the recordings still sound like the instrument. */
const ENOUGH = 0.5;

/**
 * Fill a sampler with its recordings, trying again when one will not load.
 *
 * Tone loads all or nothing: one dropped download out of 14 left the instrument
 * unloaded until the page was reloaded, so violin, harp and trumpet all played on
 * the same backup synth (reported 2026-12-31).
 */
async function fillSampler(
  sampler: LoadableSampler, urls: Record<string, string>, what: string, settled: () => void, onLoad?: () => void,
): Promise<void> {
  const total = Object.keys(urls).length;
  let missing = Object.entries(urls);
  let shortest = Infinity;
  for (let attempt = 0; missing.length > 0 && attempt < MAX_TRIES && !sampler.disposed; attempt++) {
    const wait = RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)];
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    if (sampler.disposed) break;
    const failed: typeof missing = [];
    await Promise.all(missing.map(async ([note, url]) => {
      try {
        const audio = await Tone.ToneAudioBuffer.load(url);
        if (sampler.disposed) return;
        const channels = Array.from({ length: audio.numberOfChannels }, (_, c) => audio.getChannelData(c));
        shortest = Math.min(shortest, softenSampleEnd(channels, audio.sampleRate));
        sampler.add(note as Tone.Unit.Note, new Tone.ToneAudioBuffer(audio));
      } catch {
        failed.push([note, url]);
      }
    }));
    if (sampler.disposed) break;
    missing = failed;
    // A note between recordings plays the nearest one up to 2 semitones faster.
    if (Number.isFinite(shortest)) sampler.ringSec = shortest / 2 ** (2 / 12);
    const enough = missing.length === 0 || (attempt >= SETTLE_TRY && missing.length <= total * (1 - ENOUGH));
    if (enough && !sampler.isLoaded) {
      sampler.isLoaded = true;
      onLoad?.();
    } else if (attempt === SETTLE_TRY && !sampler.isLoaded) {
      console.error(`💥 ${what}: ${missing.length} of ${total} recordings would not load, still trying`);
      warnSoundFailed(what);
    }
    if (attempt >= SETTLE_TRY && !sampler.isLoaded) sampler.gaveUp = true;
    if (sampler.isLoaded || attempt >= SETTLE_TRY) settled();
  }
  settled();
}

function createSampler(
  urls: Record<string, string>, envelope: { attack: number; release: number }, volume: number, what: string, onLoad?: () => void,
): LoadableSampler {
  const sampler = new Tone.Sampler({ urls: {}, attack: envelope.attack, release: envelope.release, volume }) as LoadableSampler;
  sampler.isLoaded = false;
  setTimeout(() => { if (!sampler.isLoaded) sampler.gaveUp = true; }, GIVE_UP_MS);
  sampler.loadedPromise = new Promise<void>((resolve) => { void fillSampler(sampler, urls, what, resolve, onLoad); });
  return sampler;
}

/**
 * Creates a Tone.Sampler loaded with general MIDI soundfont files.
 * The returned sampler has two extra properties:
 *   - `isLoaded: boolean` — true once all samples have been fetched
 *   - `loadedPromise: Promise<void>` — resolves when loading completes, or when it has
 *     failed a few times (it goes on trying; check `isLoaded`)
 *
 * Generators MUST check `isLoaded` before calling triggerAttackRelease.
 * Tone.Sampler silently produces no audio when samples aren't ready.
 *
 * @param instrumentName The folder name in MusyngKite (e.g. 'acoustic_grand_piano', 'acoustic_bass')
 * @param envelope Custom ADSR envelope (attack/release are respected by Sampler)
 * @param volume Initial volume level
 * @param onLoad Callback when loading completes
 */
export function createSoundfontSampler(
  instrumentName: string,
  envelope: { attack: number; release: number },
  volume: number = -12,
  onLoad?: () => void
): LoadableSampler {
  const resolvedInstrument = resolveSelfHostedInstrument(instrumentName);
  const sfUrl = `${BASE_URL}${resolvedInstrument}-mp3/`;

  // Sample every minor third across the most-used register. Keeping this to 12
  // files per instrument prevents cold-start decode pressure from delaying the
  // organism's first audible beat; Tone transposes these anchors for coverage.
  // The MusyngKite repo names black keys with FLATS (Db, Eb, Gb, Ab, Bb) — sharp
  // variants (Ds4.mp3, Fs4.mp3, etc.) return 404 and silently break every
  // sample-based instrument. Keep the enharmonic equivalents: D# = Eb, F# = Gb.
  // Tone.js normalizes sharp/flat spellings internally when looking up samples.
  const noteMap: Record<string, string> = {};
  const noteNames = ['C', 'Eb', 'Gb', 'A'];

  for (let octave = 3; octave <= 5; octave++) {
    for (const n of noteNames) {
      const key = `${n}${octave}`;
      noteMap[key] = `${sfUrl}${n}${octave}.mp3`;
    }
  }

  return createSampler(noteMap, envelope, volume, resolvedInstrument.replace(/_/g, ' '), onLoad);
}

/**
 * Build a Tone.Sampler from a real note-mapped multisample instrument
 * (note name -> audio URL), e.g. the Soulful Keys e-pianos served by
 * /api/loops/instruments. Lets the Organism play its OWN generated notes with a
 * real recorded instrument. Same LoadableSampler contract as the soundfont path.
 */
export function createMultisampleSampler(
  noteUrls: Record<string, string>,
  envelope: { attack: number; release: number },
  volume: number = -10,
  onLoad?: () => void,
): LoadableSampler {
  return createSampler(noteUrls, envelope, volume, 'an instrument', onLoad);
}

/** The organ's bundled preset is a piano, so it has no version of itself. */
export const hasStandIn = (performer: { realInstrument?: string }): boolean => performer.realInstrument !== 'SK_Organ01';

/**
 * The small bundled version of an instrument, to play while its real recordings
 * (up to 23 MB) download. Null for one with no bundled version of itself.
 */
export function createStandIn(
  performer: { samplerPreset: string; realInstrument?: string; envelope: { attack: number; release: number } }, volume: number,
): LoadableSampler | null {
  if (!hasStandIn(performer)) return null;
  return createSoundfontSampler(performer.samplerPreset, performer.envelope, volume);
}
