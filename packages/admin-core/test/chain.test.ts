import { expect, it } from 'vitest';
import { handle, type AdminEnv } from '../src/index.ts';

const env = { VERSION: '9.9.9' } as AdminEnv;
const ctx = {} as ExecutionContext;

it('/public/health is open and returns ok and the version', async () => {
  const res = await handle(new Request('https://admin.test/public/health'), env, ctx);
  expect(res?.status).toBe(200);
  expect(await res?.json()).toEqual({ ok: true, version: '9.9.9' });
});

it('unknown /api and /public paths 404 as JSON (after auth), other paths fall through to the static app', async () => {
  expect((await handle(new Request('https://admin.test/public/nope'), env, ctx))?.status).toBe(404);
  expect(await handle(new Request('https://admin.test/pages'), env, ctx)).toBeNull();
});
