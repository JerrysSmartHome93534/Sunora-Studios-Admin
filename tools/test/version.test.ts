import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs tool, no types
import { packageFiles } from '../set-version.mjs';

const read = (f: string) => JSON.parse(readFileSync(f, 'utf8')) as { name: string; version: string };

describe('version', () => {
  it('every package.json carries the root version (tools/set-version.mjs)', () => {
    const files = packageFiles() as string[];
    const rootVersion = read(files[0]!).version;
    expect(rootVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(files.filter((f) => read(f).version !== rootVersion)).toEqual([]);
  });

  it('the lockfile agrees with the package.json files', () => {
    const lock = JSON.parse(readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8')) as { packages: Record<string, { version?: string }> };
    const rootVersion = read((packageFiles() as string[])[0]!).version;
    const stale = Object.entries(lock.packages).filter(([k, v]) => (k === '' || /^(apps|packages|workers)\/[^/]+$/.test(k)) && v.version !== rootVersion);
    expect(stale.map(([k]) => k)).toEqual([]);
  });
});
