/**
 * Mix the whole project (instruments and audio) down to one WAV.
 *
 * Shared by Save Beat, File → Export Audio and ASTUTELY's "Master my song", so
 * there is one bounce and it sounds like pressing Play in MIX.
 */
import type { StudioTrack } from '@/hooks/useTracks';
import { applyGain, gainToPeak, planCurrentProject, renderPlan } from './renderProject';
import { audioBufferToWav } from './stemExport';

export interface ProjectBounce {
  blob: Blob;
  buffer: AudioBuffer;
  url: string;
  trackCount: number;
  /** Sounds that would not load and are NOT in the WAV. */
  missing: string[];
}

/** Null when nothing in the project makes a sound. */
export async function bounceProjectAudio(tracks: StudioTrack[], bpm: number): Promise<ProjectBounce | null> {
  const plan = await planCurrentProject(tracks, bpm);
  if (plan.trackIds.length === 0) return null;
  const { buffer, missing } = await renderPlan(plan);
  const gain = gainToPeak(buffer);
  if (gain === 1 && missing.length) throw new Error(`Could not load: ${missing.join(', ')}`);
  applyGain(buffer, gain);
  const blob = audioBufferToWav(buffer);
  return { blob, buffer, url: URL.createObjectURL(blob), trackCount: plan.trackIds.length, missing };
}
