import { describe, expect, it } from 'vitest';
import { verifyPreviewToken } from '../../src/auth/preview.ts';
import { CLAUDE, setup } from './harness.ts';

describe('preview links', () => {
  it('creates a hashed 72 h link, lists it, and revokes it', async () => {
    const t = await setup();
    const it = await t.create('page', 'Preview me');
    const r = await t.call('POST', `/api/content/${it.uuid}/preview-link`);
    expect(r.status).toBe(201);
    expect(r.body.expires_at).toBe('2026-11-29T12:00:00.000Z');
    expect(r.body.url).toBe(`https://main.localhost/preview/${r.body.token}`);
    expect(JSON.stringify(t.q('SELECT * FROM preview_token'))).not.toContain(r.body.token);
    const check = await verifyPreviewToken(t.env.DB as never, r.body.token, new Date(t.clock.now.getTime() + 3_600_000));
    expect(check).toMatchObject({ ok: true, uuid: r.body.uuid });
    const list = await t.call('GET', `/api/content/${it.uuid}/preview-links`);
    expect(list.body.links).toMatchObject([{ uuid: r.body.uuid, status: 'active', created_by: 'jerry@example.test' }]);
    expect(JSON.stringify(list.body)).not.toContain(r.body.token);
    expect((await t.call('DELETE', `/api/content/${it.uuid}/preview-link/${r.body.uuid}`)).body.revoked).toBe(true);
    expect((await verifyPreviewToken(t.env.DB as never, r.body.token, t.clock.now))).toEqual({ ok: false, reason: 'revoked' });
    expect((await t.call('GET', `/api/content/${it.uuid}/preview-links`)).body.links[0].status).toBe('revoked');
    expect((await t.call('DELETE', `/api/content/${it.uuid}/preview-link/${r.body.uuid}`)).status).toBe(404);
    expect(t.count('audit_log', "action_code LIKE 'content.preview%'")).toBe(2);
  });

  it('accepts a shorter lifetime, refuses a longer one, and a link cannot revoke another item\'s token', async () => {
    const t = await setup();
    const a = await t.create('page', 'A');
    const b = await t.create('page', 'B');
    const short = await t.call('POST', `/api/content/${a.uuid}/preview-link`, { ttl_hours: 1 });
    expect(short.body.expires_at).toBe('2026-11-26T13:00:00.000Z');
    expect((await t.call('POST', `/api/content/${a.uuid}/preview-link`, { ttl_hours: 500 })).status).toBe(422);
    expect((await t.call('DELETE', `/api/content/${b.uuid}/preview-link/${short.body.uuid}`)).status).toBe(404);
  });

  it('Claude cannot create or revoke links; a trashed item gets none', async () => {
    const t = await setup();
    const it = await t.create('page', 'X');
    expect((await t.call('POST', `/api/content/${it.uuid}/preview-link`, undefined, CLAUDE)).status).toBe(403);
    await t.call('POST', `/api/content/${it.uuid}/trash`, { row_version: 1 });
    expect((await t.call('POST', `/api/content/${it.uuid}/preview-link`)).body.error).toBe('in_trash');
  });
});
