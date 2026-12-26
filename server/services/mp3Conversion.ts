import ffmpeg from "fluent-ffmpeg";
import { randomBytes } from "crypto";
import { existsSync, mkdirSync } from "fs";
import { join, resolve as resolvePath, sep } from "path";
import { objectsDir, resolveLocalAudioPath } from "./audioPathResolver";

const CONVERSION_TIMEOUT_MS = 120_000;

export function convertToMp3(inputURL: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const convertedDir = join(objectsDir(), 'converted');
    if (!existsSync(convertedDir)) {
      mkdirSync(convertedDir, { recursive: true });
    }

    const outputFileId = `${Date.now()}-${randomBytes(8).toString('hex')}`;
    const convertedRoot = resolvePath(convertedDir);
    const outputPath = resolvePath(convertedRoot, `${outputFileId}.mp3`);
    if (!outputPath.startsWith(convertedRoot + sep)) {
      reject(new Error('Invalid converted-audio output path'));
      return;
    }

    const inputPath = resolveLocalAudioPath(inputURL);
    if (!inputPath) {
      reject(new Error('Input audio file not found or not allowed'));
      return;
    }

    console.log('🎵 Starting FFmpeg conversion:', inputPath, '→', outputPath);

    const timeout = setTimeout(() => {
      console.error('❌ FFmpeg conversion timeout after 120s');
      reject(new Error('FFmpeg conversion timeout'));
    }, CONVERSION_TIMEOUT_MS);

    ffmpeg(inputPath)
      .toFormat('mp3')
      .audioCodec('libmp3lame')
      .audioBitrate('192k')
      .on('start', (cmd: string) => {
        console.log('🎬 FFmpeg started:', cmd);
      })
      .on('progress', (progress: any) => {
        if (progress.percent) {
          console.log(`⏳ FFmpeg progress: ${Math.round(progress.percent)}%`);
        }
      })
      .on('error', (err: Error) => {
        clearTimeout(timeout);
        console.error('❌ FFmpeg error:', err.message);
        reject(err);
      })
      .on('end', () => {
        clearTimeout(timeout);
        console.log('✅ FFmpeg conversion finished');
        const serveURL = `/api/songs/converted/${outputFileId}`;
        console.log('📡 Converted file will be served at:', serveURL);
        resolve(serveURL);
      })
      .save(outputPath);
  });
}
