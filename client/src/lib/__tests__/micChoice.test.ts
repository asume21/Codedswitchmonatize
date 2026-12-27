// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseMic, chosenMic, listMics, openMic, RAW_VOICE } from '../micChoice';

const input = (deviceId: string, label: string) => ({ kind: 'audioinput', deviceId, label });
let plugged: ReturnType<typeof input>[];
const asked: unknown[] = [];

beforeEach(() => {
  localStorage.clear();
  asked.length = 0;
  plugged = [input('default', 'Default - Built-in'), input('b', 'Built-in'), input('s', 'Shure MVX2U')];
  vi.stubGlobal('navigator', { mediaDevices: {
    enumerateDevices: async () => [...plugged, { kind: 'audiooutput', deviceId: 'o', label: 'Speakers' }],
    getUserMedia: async ({ audio }: any) => {
      const id = audio.deviceId?.exact ?? 'default';
      asked.push(id);
      if (!plugged.some((d) => d.deviceId === id)) throw Object.assign(new Error('no'), { name: 'OverconstrainedError' });
      return { id, audio };
    },
  } });
});

describe('the chosen microphone', () => {
  it('lists real mics once each, without outputs', async () => {
    expect((await listMics()).map((m) => m.label)).toEqual(['Built-in', 'Shure MVX2U']);
  });

  it('is the one every recorder opens, unprocessed', async () => {
    chooseMic({ id: 's', label: 'Shure MVX2U' });
    const stream = await openMic(RAW_VOICE) as any;
    expect(stream.id).toBe('s');
    expect(stream.audio).toMatchObject({ echoCancellation: false, noiseSuppression: false, autoGainControl: false });
  });

  it('is found again by name when it comes back under another id', async () => {
    chooseMic({ id: 'old', label: 'Shure MVX2U' });
    expect((await openMic({}) as any).id).toBe('s');
  });

  it('falls back to the default when unplugged, and returns when plugged in', async () => {
    chooseMic({ id: 's', label: 'Shure MVX2U' });
    plugged = plugged.filter((d) => d.deviceId !== 's');
    expect((await openMic({}) as any).id).toBe('default');
    expect(chosenMic()?.id).toBe('s');
  });

  it('a blocked mic is reported, not hidden by trying another', async () => {
    chooseMic({ id: 's', label: 'x' });
    const blocked = vi.fn(async () => { throw Object.assign(new Error('no'), { name: 'NotAllowedError' }); });
    (navigator.mediaDevices as any).getUserMedia = blocked;
    await expect(openMic({})).rejects.toThrow('no');
    expect(blocked).toHaveBeenCalledTimes(1);
  });

  it('survives damaged storage', () => {
    for (const bad of ['{', '5', '{"id":7}', '""']) {
      localStorage.setItem('studio:microphone', bad);
      expect(chosenMic()).toBeNull();
    }
  });
});
