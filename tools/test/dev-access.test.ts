import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { JwksCache, verifyAccess } from '../../packages/admin-core/src/auth/access.ts';
import { certsServer, loadOrCreateKey, mintToken } from '../dev-access.mjs';
import { execFileSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'devaccess-'));
const NOW = Math.floor(Date.now() / 1000);
let keys: Awaited<ReturnType<typeof loadOrCreateKey>>;
let server: ReturnType<typeof certsServer>;
let port: number;

beforeAll(async () => {
  keys = await loadOrCreateKey(dir);
  server = certsServer(keys.publicJwk);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

it('keeps the key pair between runs (so tokens survive a restart)', async () => {
  expect(await loadOrCreateKey(dir)).toEqual(keys);
});

it('serves the public key only, at /cdn-cgi/access/certs on 127.0.0.1', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/cdn-cgi/access/certs`);
  const body = (await res.json()) as { keys: Record<string, unknown>[] };
  expect(body.keys).toHaveLength(1);
  expect(body.keys[0]).toMatchObject({ kty: 'RSA', kid: 'dev-access-1', alg: 'RS256' });
  expect(body.keys[0]).not.toHaveProperty('d');
  expect((await fetch(`http://127.0.0.1:${port}/other`)).status).toBe(404);
});

it('a minted token passes the Worker check in demo mode against the served keys, and only there', async () => {
  const env = { ACCESS_TEAM_DOMAIN: 'dev-access.localhost', ACCESS_AUD: 'dev-aud', ACCESS_AUD_MCP: 'dev-mcp', DEMO: '1', DEV_ACCESS_PORT: String(port) };
  const token = await mintToken({ privateJwk: keys.privateJwk, aud: 'dev-aud', email: 'me@example.test', nowSeconds: NOW });
  // The cache fetches whatever URL the Worker built; point it at the 127.0.0.1 server (dev-access.localhost may not resolve here).
  const jwks = new JwksCache(async (url) => {
    expect(url).toBe(`http://dev-access.localhost:${port}/cdn-cgi/access/certs`);
    return (await fetch(`http://127.0.0.1:${port}/cdn-cgi/access/certs`)).json() as never;
  });
  const req = (t: string) => new Request('https://admin.localhost/api/x', { headers: { 'cf-access-jwt-assertion': t } });
  expect(await verifyAccess(req(token), env, { audience: 'admin', jwks })).toMatchObject({ ok: true, identity: 'me@example.test' });
  expect(await verifyAccess(req(token), { ...env, DEMO: undefined }, { audience: 'admin', jwks })).toEqual({ ok: false, reason: 'localhost_not_demo' });
  expect(await verifyAccess(req(token), env, { audience: 'mcp', jwks })).toEqual({ ok: false, reason: 'bad_audience' });
  const svc = await mintToken({ privateJwk: keys.privateJwk, aud: 'dev-aud', service: 'tests', nowSeconds: NOW });
  expect(await verifyAccess(req(svc), env, { audience: 'admin', jwks })).toMatchObject({ ok: true, identity: 'service:tests' });
});

it('the CLI mints a three-part token and refuses a non-localhost team', () => {
  const root = new URL('../../', import.meta.url).pathname;
  const out = execFileSync('node', ['tools/dev-access.mjs', 'mint', '--email', 'a@example.test', '--aud', 'x'], { cwd: root, encoding: 'utf8' }).trim();
  expect(out.split('.')).toHaveLength(3);
  expect(() => execFileSync('node', ['tools/dev-access.mjs', 'mint', '--email', 'a@example.test', '--aud', 'x', '--team', 'acme.cloudflareaccess.com'], { cwd: root, stdio: 'pipe' })).toThrow();
});
