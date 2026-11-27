import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BACKGROUNDS, DEFAULT_PREFS, PALETTES, msUntilNextFlip, readPrefs, resolveMode, themeVars } from '../../packages/core/src/appearance.ts';
// @ts-expect-error plain .mjs tool, no types
import { check, parseTokens } from '../contrast-check.mjs';

const base = parseTokens(readFileSync(new URL('../../packages/theme/src/tokens.css', import.meta.url), 'utf8')) as Record<'light' | 'dark', Record<string, string>>;
const strip = (v: Record<string, string>) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/^--/, ''), x]));

describe('appearance palettes', () => {
  it('the default palette matches tokens.css', () => {
    const norm = (x: string) => x.replace(/\s/g, '').toLowerCase().replace(/(\d)?\.(\d+)\)$/, (_m, d, f) => `${d ?? '0'}.${f})`);
    for (const mode of ['light', 'dark'] as const) {
      const v = strip(themeVars(DEFAULT_PREFS, mode));
      for (const k of ['accent', 'on-accent', 'accent-text', 'glow-1', 'glow-2', 'glow-3']) expect(norm(v[k]!), `${mode} ${k}`).toBe(norm(base[mode][k]!));
    }
  });

  it('every palette, mode, background and high-contrast choice meets WCAG AA', () => {
    const weak: string[] = [];
    for (const p of PALETTES) for (const mode of ['light', 'dark'] as const) for (const high_contrast of [false, true]) for (const background of BACKGROUNDS) {
      const vars = { ...base[mode], ...strip(themeVars({ accent: p.code, background, high_contrast }, mode)) };
      for (const r of check(vars) as { text: string; on: string; ratio: number }[]) if (r.ratio < 4.5) weak.push(`${p.code} ${mode} hc=${high_contrast} ${background}: --${r.text} on ${r.on} ${r.ratio.toFixed(2)}`);
    }
    expect(weak).toEqual([]);
  });
});

describe('appearance preferences', () => {
  it('reads stored values and falls back per field', () => {
    expect(readPrefs(null)).toEqual(DEFAULT_PREFS);
    expect(readPrefs({ accent: 'teal', mode: 'nope', light_hour: 30, high_contrast: true, extra: 1 })).toEqual({ ...DEFAULT_PREFS, accent: 'teal', high_contrast: true });
  });

  it('resolves light/dark from mode, system and the schedule (including past midnight)', () => {
    const s = { mode: 'schedule' as const, light_hour: 7, dark_hour: 19 };
    expect(resolveMode(s, 6, false)).toBe('dark');
    expect(resolveMode(s, 7, true)).toBe('light');
    expect(resolveMode(s, 18, true)).toBe('light');
    expect(resolveMode(s, 19, false)).toBe('dark');
    const night = { mode: 'schedule' as const, light_hour: 20, dark_hour: 6 };
    expect(resolveMode(night, 23, false)).toBe('light');
    expect(resolveMode(night, 7, false)).toBe('dark');
    expect(resolveMode({ ...s, mode: 'system' }, 12, true)).toBe('dark');
    expect(resolveMode({ ...s, mode: 'light' }, 23, true)).toBe('light');
  });

  it('times the next schedule flip', () => {
    const now = new Date(2026, 10, 26, 18, 30);
    expect(msUntilNextFlip({ light_hour: 7, dark_hour: 19 }, now)).toBe(30 * 60_000);
  });

  it('plain background turns the glow off', () => {
    expect(themeVars({ accent: 'rose', background: 'plain', high_contrast: false }, 'dark')['--bg-glow']).toBe('none');
  });
});
