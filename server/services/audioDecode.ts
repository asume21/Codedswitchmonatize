import { spawn } from "child_process";
import { randomUUID } from "crypto";
import { mkdir, unlink, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";

/**
 * WebEar's one way to open audio. Mono samples to study, plus what only the
 * original channels can tell: loudness, true peak, clipping and stereo width.
 */
export interface ChannelFacts {
  /** Highest sample on either side; a mono mix hides a hot channel. */
  peak: number;
  clippedSamples: number;
  channels: 1 | 2;
  /** 0 is mono, about 0.3 a normal mix, 1 fully wide. */
  stereoWidth: number;
  /** Left against right: 1 the same, 0 unrelated, below 0 cancels in mono. */
  phaseCorrelation: number;
  /** Integrated loudness the way streaming services measure it. */
  loudnessLufs: number | null;
  loudnessRangeLu: number | null;
  truePeakDb: number | null;
}

export interface DecodedAudio {
  samples: Float32Array;
  sampleRate: number;
  facts: ChannelFacts;
}

export const SAMPLE_RATE = 44100;
/** The longest audio that is read; past this the rest is left out. */
export const MAX_AUDIO_SECONDS = 600;
const FULL_SCALE = 0.99;

/** Uploads become a file first: some formats (m4a) cannot be read from a pipe. */
export async function withAudioFile<T>(input: Buffer | string, use: (path: string) => Promise<T>): Promise<T> {
  if (typeof input === "string") return use(input);
  if (!input?.length) throw new Error("The recording is empty");
  const dir = join(tmpdir(), "codedswitch-webear");
  await mkdir(dir, { recursive: true });
  const path = join(dir, randomUUID());
  await writeFile(path, input);
  try {
    return await use(path);
  } finally {
    await unlink(path).catch(() => {});
  }
}

/**
 * ffmpeg also reads playlists, and one of those can point at another file on
 * this server or at an address inside our network. Only real audio gets in.
 */
const ONLY_AUDIO_FILES = [
  "-protocol_whitelist", "file,pipe",
  "-format_whitelist", "wav,w64,mp3,ogg,flac,aac,aiff,caf,amr,asf,mov,matroska",
];

/** Runs ffmpeg over a file, handing out its output as it comes. Resolves with its log. */
export function runFfmpeg(args: string[], onData: (chunk: Buffer) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const ff = spawn("ffmpeg", ["-hide_banner", "-nostats", "-nostdin", ...ONLY_AUDIO_FILES, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    ff.stdout.on("data", onData);
    ff.stderr.on("data", (c: Buffer) => { log = (log + c.toString()).slice(-20_000); });
    ff.on("error", (e) => reject(new Error(`ffmpeg: ${e.message}`)));
    ff.on("close", (code) => (code === 0 ? resolve(log) : reject(new Error("That file could not be read as audio"))));
  });
}

export function decodeAudio(input: Buffer | string): Promise<DecodedAudio> {
  return withAudioFile(input, async (path) => {
    const mono: Float32Array[] = [];
    let channels = 0;
    let rest = Buffer.alloc(0);
    let peak = 0, clipped = 0, ll = 0, rr = 0, lr = 0;
    const run = [0, 0];

    const read = (chunk: Buffer) => {
      let data = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      if (!channels) {
        const fmt = data.indexOf("fmt ");
        const start = data.indexOf("data");
        if (fmt < 0 || start < 0 || data.length < start + 8) { rest = Buffer.from(data); return; }
        channels = data.readUInt16LE(fmt + 10) === 1 ? 1 : 2;
        data = data.subarray(start + 8);
      }
      const size = channels * 4;
      const frames = Math.floor(data.length / size);
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        let left = 0;
        for (let c = 0; c < channels; c++) {
          const s = data.readFloatLE(i * size + c * 4);
          const level = Math.abs(s);
          if (level > peak) peak = level;
          // One full-scale sample is a peak; three in a row is a flattened wave.
          if (level >= FULL_SCALE) { run[c]++; clipped += run[c] === 3 ? 3 : run[c] > 3 ? 1 : 0; } else run[c] = 0;
          sum += s;
          if (c === 0) { left = s; ll += s * s; } else { rr += s * s; lr += left * s; }
        }
        out[i] = sum / channels;
      }
      mono.push(out);
      rest = Buffer.from(data.subarray(frames * size));
    };

    const log = await runFfmpeg([
      "-i", path, "-vn", "-t", String(MAX_AUDIO_SECONDS),
      "-af", "aformat=channel_layouts=mono|stereo,ebur128=peak=true:dualmono=true:framelog=verbose",
      "-ar", String(SAMPLE_RATE), "-c:a", "pcm_f32le", "-f", "wav", "pipe:1",
    ], read);

    const samples = new Float32Array(mono.reduce((n, part) => n + part.length, 0));
    let at = 0;
    for (const part of mono) { samples.set(part, at); at += part.length; }
    if (!samples.length) throw new Error("There is no sound in that file");

    const summary = log.slice(log.lastIndexOf("Summary:"));
    const reading = (label: RegExp): number | null => {
      const value = Number(summary.match(label)?.[1]);
      return Number.isFinite(value) ? value : null;
    };
    const lufs = reading(/I:\s+(-?[\d.]+) LUFS/);
    const side = (ll + rr - 2 * lr) / 4;
    const mid = (ll + rr + 2 * lr) / 4;
    return {
      samples,
      sampleRate: SAMPLE_RATE,
      facts: {
        peak,
        clippedSamples: clipped,
        channels: channels === 2 ? 2 : 1,
        stereoWidth: channels === 2 && mid + side > 0 ? side / (mid + side) : 0,
        phaseCorrelation: channels === 2 && ll > 0 && rr > 0 ? lr / Math.sqrt(ll * rr) : 1,
        // -70 is the meter's floor: nothing was loud enough to count.
        loudnessLufs: lufs !== null && lufs > -70 ? lufs : null,
        loudnessRangeLu: reading(/LRA:\s+(-?[\d.]+) LU\b/),
        truePeakDb: reading(/Peak:\s+(-?[\d.]+) dBFS/),
      },
    };
  });
}
