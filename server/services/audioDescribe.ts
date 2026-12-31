/**
 * WebEar audio description — the "AI listens to your track" half of WebEar.
 *
 * This is what makes WebEar a product: a text-only AI (Claude, Cursor, etc.)
 * can't hear audio, so this turns a captured clip into a plain-English read on
 * what's actually playing — instruments, genre, mood, mix problems.
 *
 * Provider chain (first one configured wins, falls back on failure):
 *   1. Gemini  — free key + free tier (Google AI Studio). Primary: $0 to test.
 *   2. OpenAI  — gpt-4o-audio-preview. Optional paid fallback so the product
 *                never goes dark if Gemini is unavailable.
 *
 * Both genuinely LISTEN to the waveform (multimodal audio), unlike the DSP
 * `analyze` path which only measures signal metrics. Ollama is intentionally
 * NOT here — it cannot accept audio input.
 */

import { anotherGeminiModelMayAnswer } from './geminiModels';
import { GoogleGenerativeAI } from '@google/generative-ai';
import OpenAI from 'openai';
import { MAX_AUDIO_SECONDS, runFfmpeg, withAudioFile } from './audioDecode';

const DESCRIBE_PROMPT =
  'Describe this audio in detail. What instruments do you hear? What is the ' +
  'genre, mood, rhythm, and tone? If it is ambient or structural, describe the ' +
  'textures and frequencies. Note any obvious mix problems (clipping, muddiness, ' +
  'harshness, weak low end). Keep it concise but highly analytical.';

// Google retires Gemini model names FAST (1.5-flash and 2.0-flash both 404'd
// within a day). So instead of one name, try a list newest→older and use the
// first that answers. An env override jumps the queue. This stops us chasing
// model names every time Google rotates them.
const GEMINI_MODEL_CANDIDATES = [
  process.env.GEMINI_AUDIO_MODEL?.trim(),
  'gemini-2.5-flash',
  'gemini-flash-latest',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash-001',
].filter((m): m is string => Boolean(m));
const OPENAI_AUDIO_MODEL = process.env.OPENAI_AUDIO_MODEL?.trim() || 'gpt-4o-audio-preview';

/** The whole recording as a small MP3: uncompressed, a song is past the providers' size limit. */
async function toSmallMp3(input: Buffer | string): Promise<string> {
  const chunks: Buffer[] = [];
  await withAudioFile(input, (path) => runFfmpeg([
    '-i', path, '-vn', '-t', String(MAX_AUDIO_SECONDS),
    '-ac', '2', '-ar', '44100', '-b:a', '128k', '-f', 'mp3', 'pipe:1',
  ], (chunk) => chunks.push(chunk)));
  if (!chunks.length) throw new Error('There is no sound in that file');
  return Buffer.concat(chunks).toString('base64');
}

async function describeWithGemini(mp3Base64: string, prompt: string): Promise<string> {
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);
  const errors: string[] = [];
  for (const modelName of GEMINI_MODEL_CANDIDATES) {
    try {
      const model = genAI.getGenerativeModel({ model: modelName });
      const result = await model.generateContent([
        { text: prompt },
        { inlineData: { mimeType: 'audio/mp3', data: mp3Base64 } },
      ]);
      return result.response.text();
    } catch (err: any) {
      // 404 = retired/unknown model name → try the next candidate. Anything
      // else (auth, quota) won't be fixed by another name, so stop.
      const msg = String(err?.message ?? err);
      errors.push(`${modelName}: ${msg}`);
      if (!anotherGeminiModelMayAnswer(err)) throw err;
    }
  }
  throw new Error(`No Gemini model accepted the request — ${errors.join(' | ')}`);
}

async function describeWithOpenAI(mp3Base64: string, prompt: string): Promise<string> {
  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY! });
  const result = await openai.chat.completions.create({
    model: OPENAI_AUDIO_MODEL,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        { type: 'input_audio', input_audio: { data: mp3Base64, format: 'mp3' } },
      ],
    }],
  });
  return result.choices[0]?.message?.content ?? 'No description returned.';
}

/** Whether at least one audio-describe provider is configured. */
export function isAudioDescribeConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY);
}

/**
 * Describe a captured audio clip via the provider chain. Accepts the raw
 * captured buffer (any ffmpeg-decodable format) and returns a plain-English
 * description. Throws only if every configured provider fails.
 */
/**
 * `prompt` lets a caller ask a specific question of the same ears. mix_coach
 * uses it to ask about masking and balance rather than genre and mood: a
 * measurement can say the low-mids hold 33% of the energy, but only listening
 * can say WHICH instruments are fighting there. Defaults to the general
 * description used by describe_audio.
 */
export async function describeAudio(
  input: Buffer | string,
  prompt: string = DESCRIBE_PROMPT,
  /** Off behind free buttons: the OpenAI fallback bills by the minute. */
  { paidFallback = true }: { paidFallback?: boolean } = {},
): Promise<string> {
  if (!isAudioDescribeConfigured()) {
    throw new Error(
      'No audio-describe provider configured. Set GEMINI_API_KEY (free at ' +
      'https://aistudio.google.com/apikey) or OPENAI_API_KEY.',
    );
  }

  const mp3Base64 = await toSmallMp3(input);

  // Ordered chain: Gemini (free) first, then OpenAI. Try each configured
  // provider; only surface an error if they all fail.
  const errors: string[] = [];

  if (process.env.GEMINI_API_KEY) {
    try {
      return await describeWithGemini(mp3Base64, prompt);
    } catch (err: any) {
      errors.push(`Gemini: ${err?.message ?? err}`);
    }
  }

  if (paidFallback && process.env.OPENAI_API_KEY) {
    try {
      return await describeWithOpenAI(mp3Base64, prompt);
    } catch (err: any) {
      errors.push(`OpenAI: ${err?.message ?? err}`);
    }
  }

  throw new Error(`All audio-describe providers failed — ${errors.join('; ') || 'none is set up'}`);
}
