import { beforeAll, describe, expect, it, vi } from 'vitest';
import { JwksCache, UNKNOWN_KID_REFETCH_MS, verifyAccess, type AccessEnv } from '../src/auth/access.ts';
import { AUD, AUD_MCP, jsonB64u, NOW_MS, NOW_S, TEAM, accessEnv, claims, fakeJwks, makeKey, req, sign, type TestKey } from './helpers.ts';

let key: TestKey;
let other: TestKey;
beforeAll(async () => {
  key = await makeKey('k1');
  other = await makeKey('k1'); // same kid, different key: signature must fail
});

const env = (over: Partial<AccessEnv> = {}): AccessEnv => accessEnv(over as never);
const check = async (token: string | undefined, e: AccessEnv = env(), audience: 'admin' | 'mcp' = 'admin', jwks = fakeJwks([key])) =>
  verifyAccess(req('/api/x', token ? { token } : {}), e, { audience, nowMs: NOW_MS, jwks: jwks.cache });

describe('verifyAccess', () => {
  it('accepts a valid user token and lowercases the email', async () => {
    const r = await check(await sign(key, claims()));
    expect(r).toMatchObject({ ok: true, identity: 'jerry@example.test', kind: 'user' });
  });

  it('accepts a service token as service:<common_name>', async () => {
    const r = await check(await sign(key, claims({ email: undefined, common_name: 'abc123.access' })));
    expect(r).toMatchObject({ ok: true, identity: 'service:abc123.access', kind: 'service' });
  });

  it('accepts aud as a plain string', async () => {
    expect((await check(await sign(key, claims({ aud: AUD })))).ok).toBe(true);
  });

  it('rejects a missing header and garbage without throwing', async () => {
    expect(await check(undefined)).toEqual({ ok: false, reason: 'no_token' });
    for (const t of ['x', 'a.b', 'a.b.c', '...', 'e30.e30.e30']) {
      const r = await check(t);
      expect(r.ok).toBe(false);
    }
    expect(await check('a'.repeat(9000))).toEqual({ ok: false, reason: 'malformed' });
  });

  it('rejects an expired token', async () => {
    expect(await check(await sign(key, claims({ exp: NOW_S - 1 })))).toEqual({ ok: false, reason: 'expired' });
    expect(await check(await sign(key, claims({ exp: undefined })))).toEqual({ ok: false, reason: 'expired' });
  });

  it('nbf: 60 s of skew is fine, more is refused', async () => {
    expect((await check(await sign(key, claims({ nbf: NOW_S + 60 })))).ok).toBe(true);
    expect(await check(await sign(key, claims({ nbf: NOW_S + 61 })))).toEqual({ ok: false, reason: 'not_yet_valid' });
  });

  it('rejects the wrong audience, and the wrong issuer', async () => {
    expect(await check(await sign(key, claims({ aud: ['other'] })))).toEqual({ ok: false, reason: 'bad_audience' });
    expect(await check(await sign(key, claims({ iss: 'https://evil.cloudflareaccess.com' })))).toEqual({ ok: false, reason: 'bad_issuer' });
    expect(await check(await sign(key, claims({ iss: `http://${TEAM}` })))).toEqual({ ok: false, reason: 'bad_issuer' });
  });

  it('keeps admin and MCP audiences apart', async () => {
    const admin = await sign(key, claims({ aud: [AUD] }));
    const mcp = await sign(key, claims({ aud: [AUD_MCP] }));
    expect((await check(admin, env(), 'admin')).ok).toBe(true);
    expect(await check(admin, env(), 'mcp')).toEqual({ ok: false, reason: 'bad_audience' });
    expect((await check(mcp, env(), 'mcp')).ok).toBe(true);
    expect(await check(mcp, env(), 'admin')).toEqual({ ok: false, reason: 'bad_audience' });
  });

  it('rejects a forged signature, alg none and HS256', async () => {
    expect(await check(await sign(other, claims()))).toEqual({ ok: false, reason: 'bad_signature' });
    const good = await sign(key, claims());
    const [h, p] = good.split('.');
    const none = `${jsonB64u({ alg: 'none', kid: 'k1' })}.${p}.`;
    expect((await check(none)).ok).toBe(false);
    const hs = await sign(key, claims(), { alg: 'HS256' });
    expect(await check(hs)).toEqual({ ok: false, reason: 'bad_alg' });
    expect(h).toBeTruthy();
  });

  it('rejects a token with neither email nor common_name', async () => {
    expect(await check(await sign(key, claims({ email: undefined })))).toEqual({ ok: false, reason: 'no_identity' });
  });

  it('fails closed when any variable is missing or still a placeholder', async () => {
    const t = await sign(key, claims());
    expect(await check(t, env({ ACCESS_TEAM_DOMAIN: '' }))).toEqual({ ok: false, reason: 'not_configured' });
    expect(await check(t, env({ ACCESS_AUD: '' }))).toEqual({ ok: false, reason: 'not_configured' });
    expect(await check(t, env({ ACCESS_AUD: undefined }))).toEqual({ ok: false, reason: 'not_configured' });
    expect(await check(t, env({ ACCESS_AUD: 'REPLACE_AFTER_ACCESS_SETUP' }))).toEqual({ ok: false, reason: 'not_configured' });
    expect(await check(t, env({ ACCESS_AUD_MCP: '' }), 'mcp')).toEqual({ ok: false, reason: 'not_configured' });
    expect(await check(t, env({ ACCESS_TEAM_DOMAIN: 'bad host/with space' }))).toEqual({ ok: false, reason: 'not_configured' });
  });

  it('fetches keys from https://<team>/cdn-cgi/access/certs', async () => {
    const j = fakeJwks([key]);
    await check(await sign(key, claims()), env(), 'admin', j);
    expect(j.state.urls).toEqual([`https://${TEAM}/cdn-cgi/access/certs`]);
  });

  it('a *.localhost team is refused unless DEMO=1; in demo the keys come over http', async () => {
    const t = await sign(key, claims({ iss: 'https://dev-access.localhost' }));
    expect(await check(t, env({ ACCESS_TEAM_DOMAIN: 'dev-access.localhost' }))).toEqual({ ok: false, reason: 'localhost_not_demo' });
    expect(await check(t, env({ ACCESS_TEAM_DOMAIN: 'dev-access.localhost', DEMO: '0' }))).toEqual({ ok: false, reason: 'localhost_not_demo' });
    const j = fakeJwks([key]);
    const r = await check(t, env({ ACCESS_TEAM_DOMAIN: 'dev-access.localhost', DEMO: '1' }), 'admin', j);
    expect(r.ok).toBe(true);
    expect(j.state.urls).toEqual(['http://dev-access.localhost:8799/cdn-cgi/access/certs']);
  });

  it('a real team never gets an http key URL, even with DEMO=1', async () => {
    const j = fakeJwks([key]);
    await check(await sign(key, claims()), env({ DEMO: '1' }), 'admin', j);
    expect(j.state.urls[0]).toMatch(/^https:/);
  });
});

describe('key cache', () => {
  it('caches for 10 minutes, then refetches', async () => {
    const j = fakeJwks([key]);
    const t = await sign(key, claims({ exp: NOW_S + 7200 }));
    const run = (ms: number) => verifyAccess(req('/api/x', { token: t }), env(), { audience: 'admin', nowMs: ms, jwks: j.cache });
    await run(NOW_MS);
    await run(NOW_MS + 5 * 60_000);
    expect(j.state.fetches).toBe(1);
    await run(NOW_MS + 10 * 60_000 + 1);
    expect(j.state.fetches).toBe(2);
  });

  it('an unknown kid refetches once, then a rotated key verifies; random kids do not hammer the endpoint', async () => {
    const rotated = await makeKey('k2');
    const j = fakeJwks([key]);
    const run = async (k: TestKey, ms: number) =>
      verifyAccess(req('/api/x', { token: await sign(k, claims({ exp: NOW_S + 7200 })) }), env(), { audience: 'admin', nowMs: ms, jwks: j.cache });
    expect((await run(key, NOW_MS)).ok).toBe(true);
    expect(j.state.fetches).toBe(1);
    // Access rotates: the new key shows up in the key set.
    j.state.keys = [key.publicJwk, rotated.publicJwk];
    expect(await run(rotated, NOW_MS + 1000)).toEqual({ ok: false, reason: 'unknown_kid' }); // too soon: no refetch
    expect(j.state.fetches).toBe(1);
    expect((await run(rotated, NOW_MS + UNKNOWN_KID_REFETCH_MS + 1)).ok).toBe(true);
    expect(j.state.fetches).toBe(2);
    const stranger = await makeKey('nope');
    expect(await run(stranger, NOW_MS + 2 * UNKNOWN_KID_REFETCH_MS + 2)).toEqual({ ok: false, reason: 'unknown_kid' });
    expect(j.state.fetches).toBe(3); // exactly one refetch for the unknown kid
  });

  it('a key-fetch failure refuses the request and keeps the error text out of the result', async () => {
    const j = fakeJwks([key]);
    j.state.fail = true;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await check(await sign(key, claims()), env(), 'admin', j);
    expect(r).toEqual({ ok: false, reason: 'keys_unavailable' });
    expect(JSON.stringify(r)).not.toContain('secret-network-detail');
    spy.mockRestore();
  });

  it('JwksCache ignores non-RSA keys and keys without kid', async () => {
    const c = new JwksCache(async () => ({ keys: [{ kty: 'EC', kid: 'e' }, { kty: 'RSA' }, key.publicJwk] as never }));
    expect(await c.get('u', 'e', NOW_MS)).toBeNull();
    expect(await c.get('u', 'k1', NOW_MS)).not.toBeNull();
  });
});
