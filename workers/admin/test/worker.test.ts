import { expect, it } from 'vitest';
import worker from '../src/index.ts';

const env = { VERSION: '1.2.3', ASSETS: { fetch: async () => new Response('asset', { headers: { 'content-type': 'text/html' } }) } } as any;
const ctx = {} as ExecutionContext;

it('serves /public/health open, refuses /api without identity, hands other paths to ASSETS with noindex', async () => {
  const h = await worker.fetch(new Request('https://admin.test/public/health'), env, ctx);
  expect(await h.json()).toEqual({ ok: true, version: '1.2.3' });
  expect((await worker.fetch(new Request('https://admin.test/api/health'), env, ctx)).status).toBe(401);
  const a = await worker.fetch(new Request('https://admin.test/x'), env, ctx);
  expect(await a.text()).toBe('asset');
  expect(a.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  expect(a.headers.get('x-content-type-options')).toBe('nosniff');
});
