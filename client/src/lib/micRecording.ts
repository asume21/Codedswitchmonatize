/** Helpers shared by everything that records from the microphone. */

const RECORDER_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];

/** The best format this browser can record; older iPhones only write mp4. */
export function recorderFormat(): { mimeType?: string } {
  const mimeType = RECORDER_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
  return mimeType ? { mimeType } : {};
}

/** The file extension for a recorded blob. */
export function recordingExtension(blob: Blob): 'm4a' | 'webm' | 'wav' {
  if (blob.type.startsWith('audio/wav')) return 'wav';
  return blob.type.startsWith('audio/mp4') ? 'm4a' : 'webm';
}

/** Why the mic did not open, in words the performer can act on. */
export function micErrorMessage(err: unknown): string {
  const { name, message } = (err ?? {}) as { name?: string; message?: string };
  if (name === 'NotAllowedError') return 'The browser is blocking the microphone. Allow it for this site, then try again.';
  if (name === 'NotFoundError') return 'No microphone was found. Check that it is plugged in.';
  return `The microphone did not open: ${message || name || 'unknown error'}`;
}
