import { beforeEach, describe, expect, it, vi } from 'vitest';
const upload = vi.hoisted(() => vi.fn());
const send = vi.hoisted(() => vi.fn());
vi.mock('@/lib/uploadAudio', () => ({ uploadAudioBlob: upload }));
vi.mock('@/lib/projectInbox', () => ({ sendToProject: send }));
import { alignTake, recordingPlacement, saveRecordingToProject } from '../recordingToProject';
import { recordingLatency } from '../timelineRecorder';

const take = { blob: new Blob(['x']), startBeat: 6, durationSeconds: 4, latencySeconds: 0.25 } as any;

describe('a transport-bar recording', () => {
  beforeEach(() => { upload.mockReset(); send.mockReset(); });

  it('lands where it started, not rounded down to the bar', () => {
    expect(recordingPlacement(6, 4, 120)).toEqual({ startBar: 1.5, bars: 2 });
  });
  it('is pulled back by the delay, or cut at the front when the song starts there', () => {
    expect(alignTake(6, 0.25, 120)).toEqual({ startBeat: 5.5, trimSeconds: 0 });
    expect(alignTake(0, 0.25, 120)).toEqual({ startBeat: 0, trimSeconds: 0.25 });
  });
  it('trusts only sensible delay reports', () => {
    expect(recordingLatency({ outputLatency: 0.04, baseLatency: 0.01 }, 0.01)).toBeCloseTo(0.1);
    expect(recordingLatency({ baseLatency: 0.01 }, NaN)).toBeCloseTo(0.06);
    expect(recordingLatency({ outputLatency: 9 }, -1)).toBeCloseTo(0.05);
  });
  it('is stored at a permanent address before MIX gets it', async () => {
    upload.mockResolvedValue('/api/internal/uploads/songs%2F1-abcdef12.wav');
    await saveRecordingToProject(take, 120, 4, () => true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ kind: 'audio', startBar: 1.375, audioUrl: '/api/internal/uploads/songs%2F1-abcdef12.wav' });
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
