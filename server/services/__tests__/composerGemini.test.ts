import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const asked: string[] = [];
let reply: (model: string) => Response;
const said = (plan: unknown) => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(plan) }] } }] });

beforeEach(() => {
  asked.length = 0;
  vi.resetModules();
  vi.stubEnv('GEMINI_API_KEY', 'test-key');
  vi.stubEnv('ANTHROPIC_API_KEY', '');
  vi.stubEnv('GEMINI_MODEL', '');
  vi.stubEnv('GEMINI_PRO_MODEL', '');
  vi.stubEnv('COMPOSER_BRAIN', 'gemini');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const model = /models\/([^:]+):/.exec(url)![1];
    asked.push(model);
    return reply(model);
  }));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the song planner', () => {
  it('asks Gemini Pro first, and Flash when Pro is busy', async () => {
    const { composer, composeDeterministic } = await import('../composer');
    const plan = composeDeterministic({ subGenre: 'trap' });
    reply = (model) => (model === 'gemini-pro-latest' ? new Response('busy', { status: 503 }) : said({ ...plan, mood: 'from flash' }));
    expect((await composer.compose({ subGenre: 'trap' })).mood).toBe('from flash');
    expect(asked).toEqual(['gemini-pro-latest', 'gemini-flash-latest']);
  });

  it.each([['Cm', 'C'], ['F# minor', 'F#'], ['Bb', 'Bb']])('keeps a plan that writes its key as %s', async (key, root) => {
    const { composer, composeDeterministic } = await import('../composer');
    reply = () => said({ ...composeDeterministic({ subGenre: 'trap' }), key });
    expect((await composer.compose({ subGenre: 'trap' })).key).toBe(root);
    expect(asked).toEqual(['gemini-pro-latest']);
  });
});

describe('what a stranger may ask the planner for', () => {
  it('bounds everything sent', async () => {
    const { readComposerInput } = await import('../composer');
    const input = readComposerInput({
      prompt: 'x'.repeat(100_000), key: { evil: true }, bpm: 1e9, sectionCount: -5, mood: 'm'.repeat(999),
      allowedStyleIds: [...Array(5000).fill('a'), 'z'.repeat(5000), 7],
    });
    expect(input.prompt).toHaveLength(500);
    expect(input.mood).toHaveLength(60);
    expect(input).toMatchObject({ key: undefined, bpm: 240, sectionCount: 1 });
    expect(input.allowedStyleIds).toHaveLength(200);
  });

  it('survives an empty body', async () => {
    const { readComposerInput } = await import('../composer');
    expect(readComposerInput(undefined).prompt).toBeUndefined();
  });
});
