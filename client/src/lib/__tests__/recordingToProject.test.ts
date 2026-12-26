import { beforeEach, describe, expect, it, vi } from 'vitest';
const upload = vi.hoisted(() => vi.fn());
const send = vi.hoisted(() => vi.fn());
vi.mock('@/lib/uploadAudio', () => ({ uploadAudioBlob: upload }));
vi.mock('@/lib/projectInbox', () => ({ sendToProject: send }));
import { recordingPlacement, saveRecordingToProject } from '../recordingToProject';

const take = { blob: new Blob(['x']), startBeat: 6, durationSeconds: 4 } as any;

describe('a transport-bar recording', () => {
  beforeEach(() => { upload.mockReset(); send.mockReset(); });

  it('lands where it started, not rounded down to the bar', () => {
    expect(recordingPlacement(6, 4, 120)).toEqual({ startBar: 1.5, bars: 2 });
  });
  it('is stored at a permanent address before MIX gets it', async () => {
    upload.mockResolvedValue('/api/internal/uploads/songs%2F1-abcdef12.wav');
    await saveRecordingToProject(take, 120, 4, () => true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ kind: 'audio', startBar: 1.5, audioUrl: '/api/internal/uploads/songs%2F1-abcdef12.wav' });
  });
  it('is dropped if someone else is signed in by the time the upload ends', async () => {
    let mine = true;
    upload.mockImplementation(async () => { mine = false; return '/x.wav'; });
    expect(await saveRecordingToProject(take, 120, 4, () => mine)).toBeNull();
    expect(send).not.toHaveBeenCalled();
    upload.mockClear();
    expect(await saveRecordingToProject(take, 120, 4, () => mine)).toBeNull();
    expect(upload).not.toHaveBeenCalled();
  });
  it('adds nothing when the upload fails', async () => {
    upload.mockRejectedValue(new Error('offline'));
    await expect(saveRecordingToProject(take, 120, 4, () => true)).rejects.toThrow('offline');
    expect(send).not.toHaveBeenCalled();
  });
});
