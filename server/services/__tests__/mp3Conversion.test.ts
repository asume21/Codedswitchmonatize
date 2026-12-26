import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const ffmpegMock = vi.hoisted(() => vi.fn());

vi.mock('fluent-ffmpeg', () => ({ default: ffmpegMock }));

import { convertToMp3 } from '../mp3Conversion';

let root: string;
let previousObjectsDir: string | undefined;

function successfulFfmpegChain() {
  const handlers: Record<string, (...args: any[]) => void> = {};
  const chain: any = {};
  chain.toFormat = vi.fn(() => chain);
  chain.audioCodec = vi.fn(() => chain);
  chain.audioBitrate = vi.fn(() => chain);
  chain.on = vi.fn((event: string, callback: (...args: any[]) => void) => {
    handlers[event] = callback;
    return chain;
  });
  chain.save = vi.fn(() => {
    queueMicrotask(() => handlers.end?.());
    return chain;
  });
  return chain;
}

beforeAll(() => {
  previousObjectsDir = process.env.LOCAL_OBJECTS_DIR;
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp3-conversion-objects-'));
  process.env.LOCAL_OBJECTS_DIR = root;
  fs.mkdirSync(path.join(root, 'songs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'songs', 'source.wav'), 'wav');
});

beforeEach(() => {
  ffmpegMock.mockReset();
  ffmpegMock.mockImplementation(() => successfulFfmpegChain());
});

afterAll(() => {
  if (previousObjectsDir === undefined) delete process.env.LOCAL_OBJECTS_DIR;
  else process.env.LOCAL_OBJECTS_DIR = previousObjectsDir;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('convertToMp3 input containment', () => {
  it('accepts a legitimate encoded internal upload key and returns a server-generated id', async () => {
    const key = 'songs/source.wav';
    const result = await convertToMp3(`/api/internal/uploads/${encodeURIComponent(key)}`);
    expect(result).toMatch(/^\/api\/songs\/converted\/\d+-[a-f0-9]{16}$/);
    expect(ffmpegMock).toHaveBeenCalledWith(fs.realpathSync(path.join(root, key)));
  });

  it.each([
    '/api/internal/uploads/..%2F..%2Foutside.wav',
    '/api/internal/uploads/../../../../outside.wav',
    '/api/internal/uploads/songs%2F..%2F..%2Foutside.wav',
    'https://evil.example.com/audio.wav',
  ])('rejects hostile or unsupported input before FFmpeg: %s', async (input) => {
    await expect(convertToMp3(input)).rejects.toThrow('not found or not allowed');
    expect(ffmpegMock).not.toHaveBeenCalled();
  });

  it('rejects an absolute path outside the objects directory before FFmpeg', async () => {
    const outside = path.join(os.tmpdir(), 'outside-conversion-input.wav');
    fs.writeFileSync(outside, 'wav');
    try {
      await expect(convertToMp3(outside)).rejects.toThrow('not found or not allowed');
      expect(ffmpegMock).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(outside, { force: true });
    }
  });

  it('rejects a missing internal object before FFmpeg', async () => {
    await expect(convertToMp3('/api/internal/uploads/songs%2Fmissing.wav'))
      .rejects.toThrow('not found or not allowed');
    expect(ffmpegMock).not.toHaveBeenCalled();
  });
});
