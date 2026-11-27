import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs tool, no types
import { check, parseTokens } from '../contrast-check.mjs';

const css = readFileSync(new URL('../../packages/theme/src/tokens.css', import.meta.url), 'utf8');

describe('brand tokens', () => {
  it('every text pair meets WCAG AA in light and dark, glow included', () => {
    for (const vars of Object.values(parseTokens(css)) as Record<string, string>[]) {
      const weak = (check(vars) as { text: string; on: string; ratio: number }[]).filter((r) => r.ratio < 4.5);
      expect(weak).toEqual([]);
    }
  });

  it('the system-dark block and the toggle-dark block hold the same values', () => {
    const media = css.match(/:root:not\(\[data-theme="light"\]\)\{([\s\S]*?)\n  \}/)![1]!.replace(/\s+/g, '');
    const toggle = css.match(/:root\[data-theme="dark"\], \.theme-dark\{([\s\S]*?)\n\}/)![1]!.replace(/\s+/g, '');
    expect(media).toBe(toggle);
  });
});
