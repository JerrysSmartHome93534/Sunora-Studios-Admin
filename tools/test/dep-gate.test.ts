import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs tool, no types
import { allowsSvelte5, gate, licenceOk } from '../dep-gate.mjs';

describe('dependency gate', () => {
  it('reads SPDX expressions', () => {
    expect(licenceOk('MIT')).toBe(true);
    expect(licenceOk('MIT OR Apache-2.0')).toBe(true);
    expect(licenceOk('(MIT OR GPL-3.0)')).toBe(true);
    expect(licenceOk('Apache-2.0 WITH LLVM-exception')).toBe(true);
    expect(licenceOk('Apache-2.0 AND LGPL-3.0-or-later')).toBe(false);
    expect(licenceOk('GPL-3.0')).toBe(false);
    expect(licenceOk(null)).toBe(false);
  });

  it('reads Svelte peer ranges', () => {
    for (const r of ['^5.0.0', '^4.0.0 || ^5.0.0', '>=3.0.0', '5.x', '^5.0.0-next.1', '*']) expect(allowsSvelte5(r), r).toBe(true);
    for (const r of ['^4.0.0', '^3.0.0 || ^4.0.0', '>=3 <5']) expect(allowsSvelte5(r), r).toBe(false);
  });

  it('the installed tree passes offline (licence, exact pins, Svelte 5)', async () => {
    const { rows, transitive } = await gate({ offline: true });
    expect(rows.filter((r: { fails: string[] }) => r.fails.length).map((r: { name: string; fails: string[] }) => `${r.name}: ${r.fails.join('; ')}`)).toEqual([]);
    expect(transitive.filter((t: { level: string }) => t.level === 'fail')).toEqual([]);
  });
});
