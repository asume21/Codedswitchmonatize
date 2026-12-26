import { afterEach, describe, expect, it, vi } from 'vitest';
import { micErrorMessage, recorderFormat, recordingExtension } from '../micRecording';

const browserThatRecords = (...types: string[]) =>
  vi.stubGlobal('MediaRecorder', { isTypeSupported: (type: string) => types.includes(type) });

describe('mic recording', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('records webm where it can, mp4 on older iPhones, else the browser default', () => {
    browserThatRecords('audio/webm;codecs=opus', 'audio/webm', 'audio/mp4');
    expect(recorderFormat()).toEqual({ mimeType: 'audio/webm;codecs=opus' });
    browserThatRecords('audio/mp4');
    expect(recorderFormat()).toEqual({ mimeType: 'audio/mp4' });
    browserThatRecords();
    expect(recorderFormat()).toEqual({});
  });

  it('names the file after what was recorded', () => {
    expect(recordingExtension(new Blob([], { type: 'audio/mp4;codecs=mp4a.40.2' }))).toBe('m4a');
    expect(recordingExtension(new Blob([], { type: 'audio/webm;codecs=opus' }))).toBe('webm');
  });

  it('only says there is no mic when there is none', () => {
    expect(micErrorMessage({ name: 'NotFoundError' })).toContain('No microphone was found');
    expect(micErrorMessage({ name: 'NotAllowedError' })).toContain('blocking');
    expect(micErrorMessage({ name: 'InvalidStateError', message: 'wrong audio category' })).toContain('wrong audio category');
  });
});
