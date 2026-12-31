import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** A recording made in the browser lives at a blob: address, and the studio reads it with fetch. */
describe.each(['index.ts', 'index.prod.ts'])('the security header in server/%s', (file) => {
  const code = readFileSync(join(process.cwd(), 'server', file), 'utf8');
  it.each(['connectSrc', 'mediaSrc'])('%s lets the studio read its own recordings', (rule) => {
    const line = code.match(new RegExp(`${rule}: \\[([^\\]]*)\\]`))?.[1];
    expect(line).toContain('"blob:"');
    expect(line).not.toContain('"*"');
  });
});
