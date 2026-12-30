/** What the vocal booth holds, and how a recording becomes one of its takes. */
import { toast } from '@/hooks/use-toast';
import { getAudioContext } from '@/lib/audioContext';
import type { TakeTicket } from '@/lib/takeVault';
import type { SavedSession } from '@/features/organism/OrganismContext';
import { addBoothTake } from './boothTakesStore';

/** The band's booth: the same takes on MAKE and on /organism. */
export const BAND_BOOTH = 'make-vocal-booth';

export interface VocalTake {
  id: string;
  name: string;
  blob: Blob;
  url: string;
  durationMs: number;
  createdAt: number;
  waveformPoints: number[]; // normalized 0–1, ~400 points for thumbnail
  latencyOffsetMs: number;
  peakDb: number;
  /** What you hear when it plays. Missing on takes recorded in the booth itself. */
  holds?: 'voice' | 'beat' | 'both';
  /** From the band: its own beat, notes and mix, so an older take is as whole as the newest. */
  session?: SavedSession;
}

export function linearToDb(linear: number) {
  return linear > 0 ? 20 * Math.log10(linear) : -Infinity;
}

async function blobToWaveform(blob: Blob, points = 400): Promise<{ waveform: number[]; peakDb: number; seconds: number }> {
  const ctx = getAudioContext();
  const buf = await blob.arrayBuffer();
  const audio = await ctx.decodeAudioData(buf);
  const data = audio.getChannelData(0);
  const blockSize = Math.floor(data.length / points);
  const waveform: number[] = [];
  let peak = 0;
  for (let i = 0; i < points; i++) {
    let rms = 0;
    for (let j = 0; j < blockSize; j++) {
      const s = data[i * blockSize + j];
      rms += s * s;
      if (Math.abs(s) > peak) peak = Math.abs(s);
    }
    waveform.push(Math.sqrt(rms / blockSize));
  }
  return { waveform, peakDb: linearToDb(peak), seconds: audio.duration };
}

/** A recording as a booth take, whichever button recorded it. */
export async function makeVocalTake(blob: Blob, durationMs: number, latencyOffsetMs = 0): Promise<VocalTake> {
  const { waveform, peakDb, seconds } = await blobToWaveform(blob)
    .catch(() => ({ waveform: new Array<number>(400).fill(0), peakDb: -Infinity, seconds: 0 }));
  return {
    id: crypto.randomUUID(),
    name: `Take ${Date.now()}`,
    blob,
    url: URL.createObjectURL(blob),
    durationMs: seconds > 0 ? seconds * 1000 : durationMs, // what was really recorded, or the playhead drifts
    createdAt: Date.now(),
    waveformPoints: waveform,
    latencyOffsetMs,
    peakDb,
  };
}

export const whatItHolds = (session: SavedSession): 'voice' | 'beat' | 'both' =>
  !session.vocalBlob ? 'beat' : session.voiceHasBeat ? 'both' : 'voice';

/**
 * Every recording of the band goes to the booth, the one place to play it: the
 * voice as the mic heard it, or the beat when there was no voice.
 * @param ticket from when the recording started.
 */
export async function keepBandTake(session: SavedSession, ticket: TakeTicket): Promise<void> {
  const blob = session.vocalBlob ?? session.beatBlob;
  if (!blob) {
    toast({ title: 'Nothing was recorded', description: 'Check the microphone and try again.', variant: 'destructive' });
    return;
  }
  addBoothTake(BAND_BOOTH, { ...(await makeVocalTake(blob, session.durationMs)), holds: whatItHolds(session), session }, ticket);
}
