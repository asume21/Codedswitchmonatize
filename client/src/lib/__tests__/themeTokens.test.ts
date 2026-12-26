import { describe, expect, it } from 'vitest';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import config from '../../../../tailwind.config';

describe('theme colours', () => {
  it('keep their background when a class adds opacity', async () => {
    const content = [{ raw: '<i class="bg-card bg-card/80 bg-muted/30 border-border/60"></i>' }];
    const { css } = await postcss([tailwind({ ...config, content } as any)]).process('@tailwind utilities', { from: undefined });
    expect(css).toContain('background-color: var(--card)');
    expect(css).toContain('color-mix(in srgb, var(--card) calc(0.8 * 100%), transparent)');
    expect(css).toContain('color-mix(in srgb, var(--muted) calc(0.3 * 100%), transparent)');
    expect(css).toContain('color-mix(in srgb, var(--border) calc(0.6 * 100%), transparent)');
  });
});
