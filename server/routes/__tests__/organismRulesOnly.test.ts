import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../db', () => ({ db: {} }));
vi.mock('../../storage', () => ({ storage: {} }));

/** Playing a beat is free and open to guests, so it must never reach a paid AI. */
describe('the Organism plays by rules', () => {
  const realFetch = globalThis.fetch;
  const outside: string[] = [];
  let base = '';
  let close = () => {};

  beforeAll(async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    vi.stubEnv('OPENAI_API_KEY', 'sk-test');
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (String(url).startsWith(base)) return realFetch(url, init);
      outside.push(String(url));
      return Promise.reject(new Error('no outside calls'));
    });
    const { createOrganismKitRoutes } = await import('../organismKits');
    const app = express().use(express.json()).use('/api/organism', createOrganismKitRoutes());
    const server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  }, 30_000);
  afterAll(() => { close(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  const post = (path: string, body: unknown) =>
    fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('plans a song without calling anyone', async () => {
    const res = await post('/api/organism/song-plan', { subGenre: 'trap', prompt: 'dark' });
    expect((await res.json()).plan.sections).toHaveLength(6);
    expect(outside).toEqual([]);
  });
});
