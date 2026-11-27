import { describe, expect, it, vi } from 'vitest';
import { allowAllRateLimit, fakeRateLimit, ipKey, rateLimitedResponse, rateLimiter, tokenKey } from '../src/auth/ratelimit.ts';

const r = (headers: Record<string, string> = {}) => new Request('https://admin.example.test/x', { headers });

describe('rateLimiter', () => {
  it('allows up to the limit per key, then denies with 429 + Retry-After', async () => {
    const fake = fakeRateLimit(3);
    const check = rateLimiter(fake, ipKey);
    const ip = { 'cf-connecting-ip': '203.0.113.9' };
    for (let i = 0; i < 3; i++) expect((await check(r(ip))).allowed).toBe(true);
    const denied = await check(r(ip));
    expect(denied).toEqual({ allowed: false, key: '203.0.113.9', reason: 'limited' });
    const res = rateLimitedResponse(denied);
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
    expect(await res.json()).toEqual({ ok: false, error: 'too many requests' });
    // another client is unaffected
    expect((await check(r({ 'cf-connecting-ip': '203.0.113.10' }))).allowed).toBe(true);
  });

  it('tokenKey hashes the credential: the key never contains token text and differs per token', async () => {
    const a = await tokenKey(r({ 'cf-access-jwt-assertion': 'header.payload.secretsig' }));
    const b = await tokenKey(r({ 'cf-access-jwt-assertion': 'header.payload.othersig' }));
    expect(a).toMatch(/^t:[0-9a-f]{32}$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain('secretsig');
    expect(await tokenKey(r({ 'cf-connecting-ip': '198.51.100.1' }))).toBe('198.51.100.1');
  });

  it('fails closed without a binding (503) unless failOpen', async () => {
    const res = await rateLimiter(undefined, ipKey)(r());
    expect(res).toMatchObject({ allowed: false, reason: 'no_binding' });
    expect(rateLimitedResponse(res).status).toBe(503);
    expect((await rateLimiter(undefined, ipKey, { failOpen: true })(r())).allowed).toBe(true);
  });

  it('a throwing binding is a denial (no error text), or an allow with failOpen', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = { limit: async () => { throw new Error('internal detail'); } };
    const res = await rateLimiter(bad, ipKey)(r());
    expect(res).toMatchObject({ allowed: false, reason: 'binding_error' });
    expect(await rateLimitedResponse(res).text()).not.toContain('internal detail');
    expect((await rateLimiter(bad, ipKey, { failOpen: true })(r())).allowed).toBe(true);
    spy.mockRestore();
  });

  it('the allow-all fake never denies', async () => {
    const check = rateLimiter(allowAllRateLimit, ipKey);
    for (let i = 0; i < 50; i++) expect((await check(r())).allowed).toBe(true);
  });
});
