import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS } from '@tpl/core/appearance';
import { jsonOf, rig, useFakes } from './setup.ts';

useFakes();
const put = (body: unknown) => ({ method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('/api/me/preferences', () => {
  it('401 without an actor, 405 on POST, other /api/me paths pass on', async () => {
    const r = await rig();
    expect((await r.call('/api/me/preferences', {}, null)).status).toBe(401);
    expect((await r.call('/api/me/preferences', { method: 'POST' })).status).toBe(405);
    expect((await r.call('/api/me/other')).status).toBe(404);
  });

  it('defaults before anything is saved; create, read back, update with row_version, stale write 409', async () => {
    const r = await rig();
    expect(await jsonOf(await r.call('/api/me/preferences'))).toEqual({ ok: true, prefs: DEFAULT_PREFS, row_version: null });
    const teal = { ...DEFAULT_PREFS, accent: 'teal', mode: 'schedule', light_hour: 6, dark_hour: 20 };
    const created = await jsonOf(await r.call('/api/me/preferences', put({ prefs: teal, row_version: null })));
    expect(created).toEqual({ ok: true, prefs: teal, row_version: 1 });
    expect((await r.call('/api/me/preferences', put({ prefs: teal, row_version: null }))).status).toBe(409);
    const rose = { ...teal, accent: 'rose', high_contrast: true };
    expect(await jsonOf(await r.call('/api/me/preferences', put({ prefs: rose, row_version: 1 })))).toEqual({ ok: true, prefs: rose, row_version: 2 });
    expect((await r.call('/api/me/preferences', put({ prefs: teal, row_version: 1 }))).status).toBe(409);
    expect((await jsonOf(await r.call('/api/me/preferences'))).prefs.accent).toBe('rose');
  });

  it('each person has their own row', async () => {
    const r = await rig();
    await r.call('/api/me/preferences', put({ prefs: { ...DEFAULT_PREFS, accent: 'rust' }, row_version: null }));
    expect((await jsonOf(await r.call('/api/me/preferences', {}, 'someone@example.test'))).prefs.accent).toBe('violet');
  });

  it('rejects unknown palettes, fields and hours', async () => {
    const r = await rig();
    for (const prefs of [{ ...DEFAULT_PREFS, accent: 'neon' }, { ...DEFAULT_PREFS, extra: 1 }, { ...DEFAULT_PREFS, dark_hour: 24 }]) {
      expect((await r.call('/api/me/preferences', put({ prefs, row_version: null }))).status).toBe(422);
    }
  });
});
