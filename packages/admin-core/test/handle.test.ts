import { beforeAll, describe, expect, it, vi } from 'vitest';
import { health } from '../src/health.ts';
import { handle, type AdminModule } from '../src/index.ts';
import { AUD, AUD_MCP, NOW_MS, NOW_S, accessEnv, claims, ctx, fakeJwks, makeKey, req, sign, type TestKey } from './helpers.ts';

let key: TestKey;
beforeAll(async () => {
  key = await makeKey();
});

const echo: AdminModule = (r, _e, _c, actor) => {
  const p = new URL(r.url).pathname;
  return p === '/api/echo' || p === '/mcp' ? Response.json({ actor }) : null;
};
const run = (r: Request, env = accessEnv(), chain: AdminModule[] = [echo, health]) => {
  const j = fakeJwks([key]);
  return handle(r, env, ctx, chain, { nowMs: NOW_MS, jwks: j.cache });
};
const adminToken = (over = {}) => sign(key, claims(over));

describe('auth gate', () => {
  it('401 JSON for /api and /mcp without a token; /public/health stays open', async () => {
    for (const p of ['/api/echo', '/api/health', '/api/nope', '/mcp']) {
      const res = await run(req(p));
      expect(res?.status, p).toBe(401);
      expect(await res?.json()).toEqual({ ok: false, error: 'unauthorized' });
    }
    expect((await run(req('/public/health')))?.status).toBe(200);
  });

  it('a valid token reaches the module chain with the actor', async () => {
    const res = await run(req('/api/echo', { token: await adminToken() }));
    expect(await res?.json()).toEqual({ actor: 'jerry@example.test' });
    const svc = await run(req('/api/echo', { token: await adminToken({ email: undefined, common_name: 'svc1' }) }));
    expect(await svc?.json()).toEqual({ actor: 'service:svc1' });
  });

  it('/api/health with a valid token returns 200', async () => {
    const res = await run(req('/api/health', { token: await adminToken() }), accessEnv());
    expect(res?.status).toBe(200);
    expect(await res?.json()).toMatchObject({ ok: true, actor: 'jerry@example.test' });
  });

  it('/mcp needs the MCP audience; the admin audience is refused there and the reverse', async () => {
    const admin = await adminToken({ aud: [AUD] });
    const mcp = await adminToken({ aud: [AUD_MCP] });
    expect((await run(req('/mcp', { token: admin })))?.status).toBe(401);
    expect((await run(req('/mcp', { token: mcp })))?.status).toBe(200);
    expect((await run(req('/api/echo', { token: mcp })))?.status).toBe(401);
  });

  it('missing variables refuse every route except /public/health', async () => {
    const token = await adminToken();
    for (const over of [{ ACCESS_TEAM_DOMAIN: '' }, { ACCESS_AUD: '' }, { ACCESS_AUD: 'REPLACE_AFTER_ACCESS_SETUP' }, { ACCESS_TEAM_DOMAIN: undefined }]) {
      const env = accessEnv(over as never);
      for (const p of ['/api/echo', '/api/health', '/mcp']) expect((await run(req(p, { token }), env))?.status, `${JSON.stringify(over)} ${p}`).toBe(401);
      expect((await run(req('/public/health'), env))?.status).toBe(200);
    }
    const noMcp = accessEnv({ ACCESS_AUD_MCP: '' });
    expect((await run(req('/mcp', { token: await adminToken({ aud: [AUD_MCP] }) }), noMcp))?.status).toBe(401);
  });

  it('an expired or wrongly-issued token is 401', async () => {
    expect((await run(req('/api/echo', { token: await adminToken({ exp: NOW_S - 5 }) })))?.status).toBe(401);
    expect((await run(req('/api/echo', { token: await adminToken({ iss: 'https://x.cloudflareaccess.com' }) })))?.status).toBe(401);
  });

  it('an unknown AUTH_MODE refuses everything', async () => {
    const env = accessEnv({ AUTH_MODE: 'none' });
    expect((await run(req('/api/echo', { token: await adminToken() }), env))?.status).toBe(401);
  });
});

describe('cross-site writes', () => {
  const post = async (origin: string | null, extra: Record<string, string> = {}, path = '/api/echo') =>
    run(req(path, { method: 'POST', headers: { ...(origin !== null ? { origin } : {}), ...extra }, token: await adminToken() }));

  it('403 cross_site_request for a foreign, null or malformed Origin', async () => {
    for (const o of ['https://evil.example', 'null', 'not a url', 'http://admin.example.test', 'https://admin.example.test:8443', 'https://admin.example.test.evil.com', 'https://user@admin.example.test']) {
      const res = await post(o);
      expect(res?.status, o).toBe(403);
      expect(await res?.json()).toEqual({ ok: false, error: 'cross_site_request' });
    }
  });

  it('403 before any identity work, even without a token', async () => {
    const res = await run(req('/api/echo', { method: 'POST', headers: { origin: 'https://evil.example' } }));
    expect(res?.status).toBe(403);
  });

  it('allows the admin host, no Origin (curl, service tokens), and GET from anywhere', async () => {
    expect((await post('https://admin.example.test'))?.status).toBe(200);
    expect((await post(null))?.status).toBe(200);
    expect((await run(req('/api/echo', { headers: { origin: 'https://evil.example' }, token: await adminToken() })))?.status).toBe(200);
  });

  it('no Origin but Sec-Fetch-Site: cross-site is refused', async () => {
    expect((await post(null, { 'sec-fetch-site': 'cross-site' }))?.status).toBe(403);
    expect((await post(null, { 'sec-fetch-site': 'same-origin' }))?.status).toBe(200);
  });

  it('no admin hosts configured: any Origin is refused', async () => {
    const res = await run(req('/api/echo', { method: 'POST', headers: { origin: 'https://admin.example.test' }, token: await adminToken() }), accessEnv({ ADMIN_HOSTS: '' }));
    expect(res?.status).toBe(403);
  });

  it('http://localhost is accepted only in demo mode', async () => {
    const t = await adminToken();
    const w = (env = accessEnv()) => run(req('/api/echo', { method: 'POST', headers: { origin: 'http://localhost:8787' }, token: t }), env);
    expect((await w())?.status).toBe(403);
    expect((await w(accessEnv({ DEMO: '1' })))?.status).toBe(200);
  });
});

describe('responses', () => {
  it('error bodies never contain exception or library text', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const boom: AdminModule = () => {
      throw new Error('SQLITE_ERROR: no such table secret_table (library detail)');
    };
    const res = await run(req('/api/echo', { token: await adminToken() }), accessEnv(), [boom]);
    expect(res?.status).toBe(500);
    const text = await res!.text();
    expect(JSON.parse(text)).toEqual({ ok: false, error: 'internal error' });
    expect(text).not.toMatch(/SQLITE|secret_table|library/);
    expect(spy).toHaveBeenCalled(); // detail goes to the log
    spy.mockRestore();
  });

  it('a key-fetch failure is a clean 401, not exception text', async () => {
    const j = fakeJwks([key]);
    j.state.fail = true;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await handle(req('/api/echo', { token: await adminToken() }), accessEnv(), ctx, [echo], { nowMs: NOW_MS, jwks: j.cache });
    expect(res?.status).toBe(401);
    expect(await res!.text()).not.toMatch(/boom|secret-network-detail/);
    spy.mockRestore();
  });

  it('every handled response carries noindex and the security headers', async () => {
    for (const r of [req('/public/health'), req('/api/echo'), req('/api/echo', { token: await adminToken() }), req('/public/missing')]) {
      const res = (await run(r))!;
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('strict-transport-security')).toContain('max-age=31536000');
      expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
      expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin');
      expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'");
    }
  });

  it('/robots.txt disallows everything', async () => {
    const res = (await run(req('/robots.txt')))!;
    expect(await res.text()).toBe('User-agent: *\nDisallow: /\n');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('non-GET /public routes other than /public/auth are 405', async () => {
    expect((await run(req('/public/health', { method: 'POST' })))?.status).toBe(405);
  });

  it('paths outside /api, /mcp and /public fall through to the static app', async () => {
    expect(await run(req('/content/pages'))).toBeNull();
  });
});

describe('purges after a write (no cron needed for publish to go live)', () => {
  const waits: Promise<unknown>[] = [];
  const recCtx = { waitUntil: (p: Promise<unknown>) => void waits.push(p), passThroughOnException: () => {} } as unknown as ExecutionContext;
  const fail: AdminModule = (r) => (new URL(r.url).pathname === '/api/fail' ? Response.json({ ok: false }, { status: 409 }) : null);
  const go = async (path: string, method: string, opts: { purgeAfterWrite?: boolean } = {}) => {
    waits.length = 0;
    const j = fakeJwks([key]);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await handle(req(path, { method, token: await adminToken() }), accessEnv(), recCtx, [echo, fail], { nowMs: NOW_MS, jwks: j.cache, ...opts });
    await Promise.all(waits); // the background send never throws into the request
    spy.mockRestore();
    return waits.length;
  };

  it('a successful write schedules one background purge send; reads and failed writes do not', async () => {
    expect(await go('/api/echo', 'POST')).toBe(1);
    expect(await go('/api/echo', 'GET')).toBe(0);
    expect(await go('/api/fail', 'POST')).toBe(0);
    expect(await go('/api/echo', 'POST', { purgeAfterWrite: false })).toBe(0);
  });
});
