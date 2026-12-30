import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ send: vi.fn(), upload: vi.fn(async (_file: Blob, _name: string) => '/objects/a.wav'), decode: vi.fn(async () => ({})) }));
vi.mock('../projectInbox', () => ({ sendToProject: h.send }));
vi.mock('../uploadAudio', () => ({ uploadAudioBlob: h.upload }));
vi.mock('../audioContext', () => ({ getAudioContext: () => ({ decodeAudioData: h.decode }) }));

import { importAudioFiles, trackNameFor } from '../importAudioFiles';

const file = (name: string) => new File(['x'], name);
beforeEach(() => vi.clearAllMocks());

describe('audio files onto the timeline', () => {
  it('each file gets its own track, at its real length', async () => {
    expect(await importAudioFiles([file('hook.wav'), file('hook.wav')])).toEqual([]);
    const sent = h.send.mock.calls.map(([item]) => item);
    expect(sent.map((s) => s.name)).toEqual(['hook', 'hook']);
    expect(sent[0].trackId).not.toBe(sent[1].trackId);
    expect(sent[0].bars).toBeUndefined(); // the timeline then reads it from the file
  });

  it('one bad file does not stop the others, and nothing is uploaded for it', async () => {
    h.decode.mockRejectedValueOnce(new Error('not audio'));
    const failed = await importAudioFiles([file('notes.pdf'), file('beat.mp3')]);
    expect(failed).toEqual([{ name: 'notes', reason: 'this browser cannot play it' }]);
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it('says so when it could not be saved', async () => {
    h.upload.mockRejectedValueOnce(new Error('no room'));
    expect(await importAudioFiles([file('a.wav')])).toEqual([{ name: 'a', reason: 'no room' }]);
    expect(h.send).not.toHaveBeenCalled();
  });

  it('a hostile file name is only ever a short plain name', () => {
    expect(trackNameFor(`${'x'.repeat(5000)}.wav`)).toHaveLength(80);
    expect(trackNameFor('a\u0000b\u202egpj.\n.wav')).toBe('abgpj.');
    expect(trackNameFor('\u0007.wav')).toBe('Audio');
  });
});
