import { ApiError, apiRequest } from '@/lib/queryClient';
import type { Song } from '../../../shared/schema';

/** Writes down a song's words (costs credits) and saves them on the song. Null when it heard none. */
export async function transcribeSong(song: Song, signal?: AbortSignal): Promise<string | null> {
  const fileUrl = song.accessibleUrl || song.originalUrl;
  if (!fileUrl) throw new Error('This song has no audio file.');
  const response = await apiRequest('POST', '/api/transcribe', { fileUrl, songId: song.id }, { signal });
  const { transcription } = await response.json();
  const text = typeof transcription === 'string' ? transcription : transcription?.text;
  return typeof text === 'string' && text.trim() ? text.trim() : null;
}

/** What went wrong, in words the user can act on. */
export function whyItFailed(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Sign in first, then try again.';
    if (error.status === 402) return "You don't have enough credits for this. You can add some on the Billing page.";
    if (error.status === 404) return "That song's file is no longer on the server. Upload it again.";
  }
  return error instanceof Error && error.message ? error.message : 'Please try again.';
}
