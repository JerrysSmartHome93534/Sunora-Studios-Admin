import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { scriptHash } from '../../packages/core/src/csp.ts';

const root = new URL('../../', import.meta.url).pathname;
const SCRIPT = '\n\t\t\t\t{ const el = document.currentScript.parentElement; import("/_app/start.js"); }\n\t\t\t';
const build = () => {
  const dir = mkdtempSync(join(tmpdir(), 'csp-'));
  mkdirSync(join(dir, 'build'));
  writeFileSync(join(dir, 'build', 'index.html'), `<!doctype html><html><head><link href="/x.css" rel="stylesheet"></head><body><div style="display: contents"><script>${SCRIPT}</script></div></body></html>`);
  return join(dir, 'build');
};
const csp = (args: string[]) => execFileSync('node', ['tools/security/csp.mjs', ...args], { cwd: root, encoding: 'utf8' });

it('admin: hashes the inline script of the built index.html and writes _headers', async () => {
  const b = build();
  const common = ['admin', '--build', b, '--config', 'config/demo.site.config.jsonc', '--demo'];
  expect(csp(common)).toContain(`script-src 'self' '${await scriptHash(SCRIPT)}';`);
  csp([...common, '--write-headers']);
  const headers = readFileSync(join(b, '_headers'), 'utf8');
  expect(headers).toContain(`'${await scriptHash(SCRIPT)}'`);
  expect(headers).toContain('X-Robots-Tag: noindex, nofollow');
  expect(headers).toContain('img-src \'self\' data: blob: https://media.localhost');
});

it('admin: the demo config needs --demo (its team domain is *.localhost)', () => {
  const b = build();
  expect(() => csp(['admin', '--build', b, '--config', 'config/demo.site.config.jsonc'])).toThrow();
});

it('site: prints the policy for an allow-list', () => {
  const out = csp(['site', '--media', 'media.example.com', '--origins', 'https://plausible.io,http://bad.example']);
  expect(out).toContain("script-src 'self' https://plausible.io;");
  expect(out).not.toContain('bad.example');
});
