/** Audio files from the computer, onto the timeline: each one on its own track. */
import { getAudioContext } from './audioContext';
import { sendToProject } from './projectInbox';
import { uploadAudioBlob } from './uploadAudio';

/** File names are other people's text: no control characters, and a length that fits a track. */
export const trackNameFor = (fileName: string): string =>
  fileName.replace(/\.[^.]{1,5}$/, '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 80) || 'Audio';

/** @returns the files that could not be used, and why. */
export async function importAudioFiles(files: File[]): Promise<{ name: string; reason: string }[]> {
  const failed: { name: string; reason: string }[] = [];
  for (const file of files) {
    const name = trackNameFor(file.name);
    try {
      await getAudioContext().decodeAudioData(await file.arrayBuffer());
    } catch {
      failed.push({ name, reason: 'this browser cannot play it' });
      continue;
    }
    try {
      const audioUrl = await uploadAudioBlob(file, name);
      sendToProject({ kind: 'audio', trackId: `file-${crypto.randomUUID()}`, name, audioUrl, source: 'file' });
    } catch (err) {
      failed.push({ name, reason: String((err as Error)?.message ?? err) });
    }
  }
  return failed;
}
