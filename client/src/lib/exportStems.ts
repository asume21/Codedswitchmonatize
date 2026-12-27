/**
 * Export stems: the finished song, then one WAV per audible track, instruments included, all the same
 * length and starting at bar 1, plus each instrument's notes as MIDI. One zip,
 * so the browser doesn't block a burst of downloads.
 */
import { zipSync } from 'fflate';
import type { StudioTrack } from '@/hooks/useTracks';
import { exportTracksToMidi } from '@/lib/midiExport';
import { applyGain, gainToPeak, planCurrentProject, renderPlan } from '@/lib/renderProject';
import { DEFAULT_MASTER, isMastered } from '@/lib/mixStrip';
import { audioBufferToWav } from '@/lib/stemExport';

export interface StemSource {
  name: string;
  ext: 'wav' | 'mid';
}

/** "01 Lead Vocal.wav" … — numbered (keeps order, makes names unique) and filesystem-safe. */
export function stemFileNames(stems: StemSource[]): string[] {
  const width = Math.max(2, String(stems.length).length);
  return stems.map((s, i) => {
    // Drop an audio/MIDI extension the name already carries ("clap.wav" → "clap").
    const base = (s.name || 'Track').replace(/\.(wav|mp3|webm|ogg|m4a|aac|flac|mid|midi)$/i, '');
    const safe = base.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim() || 'Track';
    return `${String(i + 1).padStart(width, '0')} ${safe}.${s.ext}`;
  });
}

export function buildStemsZip(files: Array<{ fileName: string; data: Uint8Array }>): Uint8Array {
  const entries: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
  for (const f of files) {
    // WAV barely compresses; store it. MIDI is tiny either way.
    entries[f.fileName] = [f.data, { level: f.fileName.endsWith('.wav') ? 0 : 6 }];
  }
  return zipSync(entries);
}

export interface StemsExport {
  data: Uint8Array;
  /** Sounds that would not load and are NOT in the stems. */
  missing: string[];
}

/** Render every audible track and return the zip (null if there is nothing to export). */
export async function exportStemsZip(tracks: StudioTrack[], bpm: number): Promise<StemsExport | null> {
  const plan = await planCurrentProject(tracks, bpm);
  if (plan.trackIds.length === 0) return null;
  const stems = plan.trackIds.map((id) => tracks.find((t) => t.id === id)!);

  // One gain for all of them, so playing the stems together gives the mix back.
  // The compressor and limiter react to the whole song, so stems stay clean and
  // the finished song goes in beside them.
  const song = (await renderPlan(plan)).buffer;
  const clean = { ...plan, master: { ...DEFAULT_MASTER, returns: plan.master.returns } };
  const gain = gainToPeak(isMastered(plan.master) ? (await renderPlan(clean)).buffer : song);
  const missing = new Set<string>();
  const names = stemFileNames(stems.map((t) => ({ name: t.name, ext: 'wav' as const })));
  applyGain(song, gainToPeak(song));
  const files: Array<{ fileName: string; data: Uint8Array }> = [
    { fileName: `${'0'.repeat(Math.max(2, String(stems.length).length))} Full song.wav`, data: new Uint8Array(await audioBufferToWav(song).arrayBuffer()) },
  ];
  for (let i = 0; i < stems.length; i++) {
    const track = stems[i];
    // One at a time: every stem is as long as the song, and phones have little memory.
    const stem = await renderPlan(clean, track.id);
    stem.missing.forEach((name) => missing.add(name));
    applyGain(stem.buffer, gain);
    files.push({ fileName: names[i], data: new Uint8Array(await audioBufferToWav(stem.buffer).arrayBuffer()) });
    if (track.notes?.length) {
      files.push({
        fileName: names[i].replace(/\.wav$/, '.mid'),
        data: exportTracksToMidi([track as any], { bpm, projectName: track.name }),
      });
    }
  }
  return { data: buildStemsZip(files), missing: [...missing] };
}
