import { describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError, SessionEndedError, StaleRowVersionError, createApi, withQuery } from './api.ts';

const reply = (status: number, body?: unknown, extra: Partial<Response> = {}) =>
  vi.fn(async () => Object.assign(new Response(body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body), { status }), extra));

describe('api error mapping', () => {
  it('returns parsed JSON on 200 and sends JSON bodies same-origin', async () => {
    const f = reply(200, { ok: true, n: 1 });
    const api = createApi({ fetch: f as unknown as typeof fetch });
    expect(await api.post('/api/x', { a: 1 })).toEqual({ ok: true, n: 1 });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/x');
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin', body: '{"a":1}' });
  });

  it('401 throws SessionEndedError and notifies listeners exactly once', async () => {
    const api = createApi({ fetch: reply(401, { ok: false, error: 'unauthorized' }) as unknown as typeof fetch });
    const seen = vi.fn();
    const off = api.onSessionEnded(seen);
    await expect(api.get('/api/a')).rejects.toBeInstanceOf(SessionEndedError);
    await expect(api.get('/api/b')).rejects.toBeInstanceOf(SessionEndedError);
    expect(seen).toHaveBeenCalledTimes(1);
    off();
  });

  it('a redirect (Access sign-in page) also ends the session', async () => {
    const f = vi.fn(async () => ({ type: 'opaqueredirect', status: 0, ok: false, text: async () => '' }) as unknown as Response);
    await expect(createApi({ fetch: f as unknown as typeof fetch }).get('/api/a')).rejects.toBeInstanceOf(SessionEndedError);
  });

  it('409 stale_row_version is its own error; other 409s are plain ApiError', async () => {
    await expect(createApi({ fetch: reply(409, { ok: false, error: 'stale_row_version' }) as unknown as typeof fetch }).put('/api/x', {})).rejects.toBeInstanceOf(StaleRowVersionError);
    const e = await createApi({ fetch: reply(409, { ok: false, error: 'path taken' }) as unknown as typeof fetch }).put('/api/x', {}).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).not.toBeInstanceOf(StaleRowVersionError);
    expect(e).toMatchObject({ status: 409, code: 'path taken' });
  });

  it('other errors carry status and the server code; non-JSON falls back to http_<status>', async () => {
    expect(await createApi({ fetch: reply(404, { ok: false, error: 'not found' }) as unknown as typeof fetch }).get('/api/x').catch((x: unknown) => x)).toMatchObject({ status: 404, code: 'not found' });
    expect(await createApi({ fetch: reply(502, '<html>bad gateway</html>') as unknown as typeof fetch }).get('/api/x').catch((x: unknown) => x)).toMatchObject({ status: 502, code: 'http_502' });
  });

  it('a failed fetch is a NetworkError, not a session end', async () => {
    const f = vi.fn(async () => {
      throw new TypeError('failed');
    });
    const api = createApi({ fetch: f as unknown as typeof fetch });
    const seen = vi.fn();
    api.onSessionEnded(seen);
    await expect(api.get('/api/x')).rejects.toBeInstanceOf(NetworkError);
    expect(seen).not.toHaveBeenCalled();
  });

  it('withQuery drops empty values and appends to an existing query', () => {
    expect(withQuery('/api/x', { site: 'main', locale: '', n: 2, z: undefined })).toBe('/api/x?site=main&n=2');
    expect(withQuery('/api/x?a=1', { b: 2 })).toBe('/api/x?a=1&b=2');
    expect(withQuery('/api/x')).toBe('/api/x');
  });
});
