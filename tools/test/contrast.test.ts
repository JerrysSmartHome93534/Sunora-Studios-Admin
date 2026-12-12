import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs tool, no types
import { check, parseTokens } from '../contrast-check.mjs';

const css = readFileSync(new URL('../../packages/theme/src/tokens.css', import.meta.url), 'utf8');

describe('brand tokens', () => {
  it('every text pair meets WCAG AA in light and dark, glow included', () => {
    for (const vars of Object.values(parseTokens(css)) as Record<string, string>[]) {
      const weak = (check(vars) as { text: string; on: string; ratio: number; min: number }[]).filter((r) => r.ratio < r.min);
      expect(weak).toEqual([]);
    }
  });
});
