import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { anotherGeminiModelMayAnswer, geminiTextModels, geminiThinking } from '../geminiModels';

/** Each request the app made, as "who:model", and what each one answers. */
const calls: string[] = [];
let answer: (who: string, model: string) => { status?: number; text?: string };

vi.mock('openai', () => ({
  default: class {
    who: string;
    constructor(opts: { baseURL?: string }) {
      this.who = opts.baseURL?.includes('googleapis') ? 'gemini' : opts.baseURL?.includes('x.ai') ? 'grok' : 'openai';
    }
    chat = {
      completions: {
        create: async ({ model }: { model: string }) => {
          calls.push(`${this.who}:${model}`);
          const { status, text } = answer(this.who, model);
          if (status) throw Object.assign(new Error(`HTTP ${status}`), { status });
          return { model, choices: [{ message: { content: text ?? '' } }] };
        },
      },
    };
  },
}));

const ask = async (options = {}) => (await import('../grok')).makeAICall([{ role: 'user', content: 'hi' }], options);

beforeEach(() => {
  calls.length = 0;
  vi.resetModules();
  vi.stubEnv('GEMINI_API_KEY', 'test-key');
  vi.stubEnv('OPENAI_API_KEY', 'sk-test');
  vi.stubEnv('XAI_API_KEY', 'xai-test');
  vi.stubEnv('ANTHROPIC_API_KEY', '');
  vi.stubEnv('OLLAMA_BASE_URL', '');
  vi.stubEnv('GEMINI_MODEL', '');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('Gemini leads the AI', () => {
  it('answers first, and nothing else is paid', async () => {
    answer = () => ({ text: 'yo' });
    await ask();
    expect(calls).toEqual(['gemini:gemini-flash-latest']);
  });

  it('asks its lighter model when the first is busy, before any backup', async () => {
    answer = (_who, model) => (model === 'gemini-flash-latest' ? { status: 503 } : { text: 'yo' });
    await ask();
    expect(calls).toEqual(['gemini:gemini-flash-latest', 'gemini:gemini-flash-lite-latest']);
  });

  it('goes straight to a backup when the balance is empty', async () => {
    answer = (who) => (who === 'gemini' ? { status: 402 } : { text: 'yo' });
    await ask();
    expect(calls).toEqual(['gemini:gemini-flash-latest', 'openai:gpt-4.1']);
  });

  it('never hands back an empty answer', async () => {
    answer = (who) => (who === 'gemini' ? { text: '' } : { text: 'yo' });
    expect((await ask()).choices[0].message.content).toBe('yo');
  });

  it('writes music with Pro, and Flash is its backup', async () => {
    answer = (_who, model) => (model === 'gemini-pro-latest' ? { status: 503 } : { text: 'yo' });
    await ask({ forMusic: true });
    expect(calls).toEqual(['gemini:gemini-pro-latest', 'gemini:gemini-flash-latest']);
  });

  it('still lets someone pick another AI', async () => {
    answer = () => ({ text: 'yo' });
    await ask({ preferredProvider: 'grok' });
    expect(calls).toEqual(['grok:grok-3']);
  });
});

describe('Gemini models', () => {
  it('lists each model once', () => {
    vi.stubEnv('GEMINI_MODEL', 'gemini-flash-lite-latest');
    expect(geminiTextModels()).toEqual(['gemini-flash-lite-latest']);
  });

  it.each([
    [{ status: 503 }, true], [{ status: 404 }, true], [{ status: 402 }, false], [{ status: 400 }, false],
    [new Error('Gemini HTTP 503'), true], [new Error('[402 Payment Required] credits are depleted'), false],
    [new DOMException('The operation was aborted due to timeout', 'TimeoutError'), true],
    [new Error('Cannot read properties of undefined'), false],
  ])('knows whether to try the next one: %o', (error, expected) => {
    expect(anotherGeminiModelMayAnswer(error)).toBe(expected);
  });

  it('only asks newer models to think less', () => {
    expect(geminiThinking('gemini-2.5-flash')).toEqual({});
    expect(geminiThinking('gemini-flash-latest')).toEqual({ thinkingConfig: { thinkingLevel: 'low' } });
  });
});
