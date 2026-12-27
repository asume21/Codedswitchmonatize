import { beforeEach, describe, expect, it, vi } from 'vitest';
const apiRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/queryClient', async (original) => ({ ...(await original<object>()), apiRequest }));
import { ApiError } from '@/lib/queryClient';
import { transcribeSong, whyItFailed } from '../transcribeSong';

const song = { id: 's1', name: 'x', accessibleUrl: '/api/internal/uploads/songs/a.mp3' } as any;
const reply = (body: unknown) => apiRequest.mockResolvedValue({ json: async () => body });
beforeEach(() => apiRequest.mockReset());

describe('transcribeSong', () => {
  it('sends the song id, so the words are kept and never paid for twice', async () => {
    reply({ transcription: { text: ' hey ' } });
    expect(await transcribeSong(song)).toBe('hey');
    expect(apiRequest.mock.calls[0][2]).toEqual({ fileUrl: song.accessibleUrl, songId: 's1' });
  });
  it('reads both answers the server has given, and nothing as nothing', async () => {
    reply({ transcription: 'plain' });
    expect(await transcribeSong(song)).toBe('plain');
    for (const empty of [{}, { transcription: { text: '  ' } }, { transcription: { text: 5 } }]) {
      reply(empty);
      expect(await transcribeSong(song)).toBeNull();
    }
  });
  it('says so when it is the credits', () => {
    expect(whyItFailed(new ApiError(402, 'x'))).toMatch(/credits/);
    expect(whyItFailed(null)).toBe('Please try again.');
  });
});
