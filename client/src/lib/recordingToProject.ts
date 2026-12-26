/**
 * A transport-bar recording → an audio track in the MIX project.
 *
 * The one place these recordings are saved. There used to be two: Stop
 * uploaded the take, while Pause added a `blob:` URL that died with the tab.
 */
import type { RecordingResult } from '@/lib/timelineRecorder';
import { uploadAudioBlob } from '@/lib/uploadAudio';
import { sendToProject } from '@/lib/projectInbox';

/** MIX lays tracks out in 4-beat bars whatever the time signature says. */
const MIX_BEATS_PER_BAR = 4;

/** Keeps the exact start: rounding down to a bar would play the take early. */
export function recordingPlacement(startBeat: number, durationSeconds: number, bpm: number) {
  const beats = (durationSeconds / 60) * bpm;
  return {
    startBar: Math.max(0, startBeat) / MIX_BEATS_PER_BAR,
    bars: Math.max(1, Math.ceil(beats / MIX_BEATS_PER_BAR)),
  };
}

/** `stillMine`: is the person who recorded this still signed in? Returns null (saves nothing) if not. */
export async function saveRecordingToProject(
  result: RecordingResult, bpm: number, beatsPerBar: number, stillMine: () => boolean,
): Promise<string | null> {
  if (!stillMine()) return null;
  const name = `Recording @ Bar ${Math.floor(result.startBeat / Math.max(1, beatsPerBar)) + 1}`;
  const audioUrl = await uploadAudioBlob(result.blob, name);
  if (!stillMine()) return null; // the account changed during the upload
  sendToProject({
    kind: 'audio',
    trackId: `recording-${Date.now()}`,
    name,
    audioUrl,
    bpm,
    ...recordingPlacement(result.startBeat, result.durationSeconds, bpm),
    color: '#ef4444',
    source: 'recording',
  });
  return name;
}
