import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CREDIT_COSTS } from '../../../shared/creditCosts';

/** The words video gets its words from a paid AI, so both ways to it need an account and credits. */
describe.each([
  ['speechCorrection.ts', '/api/speech-correction/transcribe'],
  ['transcription.ts', '/api/transcribe'],
])('writing down words in %s', (file, path) => {
  it('asks for an account and credits before the AI', () => {
    const code = readFileSync(join(process.cwd(), 'server/routes', file), 'utf8');
    const route = code.slice(code.indexOf(`"${path}"`));
    const gates = route.slice(0, route.indexOf('async (req'));
    expect(gates).toContain('requireAuth()');
    expect(gates).toContain('requireCredits(CREDIT_COSTS.TRANSCRIPTION');
    expect(route.slice(0, 6000)).toMatch(/deductCredits\(/);
    expect(CREDIT_COSTS.TRANSCRIPTION).toBeGreaterThan(0);
  });
});
