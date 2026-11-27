import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@tpl/core/ids';
import { sendEmail } from '../../src/modules/audience/email.ts';
import { setup } from './harness.ts';

function seedMessages(t: ReturnType<typeof setup>) {
  const site = (code: string) => t.one<{ site_key: number }>('SELECT site_key FROM site_catalog WHERE site_code = ?', code).site_key;
  const msg = (code: string, o: Record<string, unknown> = {}) => {
    const id = uuidv7();
    t.sql
      .prepare('INSERT INTO messages (message_uuid, site_key, name, email, body, fields_json, status_code, is_test) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, site(code), (o.name as string) ?? 'Ana', (o.email as string) ?? 'ana@example.org', (o.body as string) ?? 'Hello <b>there</b>', JSON.stringify(o.fields ?? {}), (o.status as string) ?? 'new', (o.test as number) ?? 0);
    return id;
  };
  return { site, msg };
}

describe('inbox', () => {
  it('lists newest first, hides test rows by default, filters by status / site / form, pages', async () => {
    const t = setup();
    const { msg } = seedMessages(t);
    const a = msg('main');
    msg('main', { status: 'read' });
    msg('talent');
    msg('main', { test: 1 });
    const all = await t.call('GET', '/api/inbox/messages');
    expect(all.body.items).toHaveLength(3);
    expect(all.body.items[0]).toMatchObject({ site: 'talent', is_test: false });
    expect((await t.call('GET', '/api/inbox/messages?include_test=1')).body.items).toHaveLength(4);
    expect((await t.call('GET', '/api/inbox/messages?status=new&site=main')).body.items.map((m: { uuid: string }) => m.uuid)).toEqual([a]);
    expect((await t.call('GET', '/api/inbox/messages?status=bogus')).status).toBe(422);
    const p1 = await t.call('GET', '/api/inbox/messages?limit=2');
    expect(p1.body.items).toHaveLength(2);
    expect((await t.call('GET', `/api/inbox/messages?limit=2&cursor=${p1.body.next_cursor}`)).body.items).toHaveLength(1);
  });

  it('filters by form and returns visitor text exactly as written, with extra fields', async () => {
    const t = setup();
    const { msg, site } = seedMessages(t);
    const form = uuidv7();
    t.sql.prepare("INSERT INTO form_definition (form_definition_uuid, site_key, form_code, display) VALUES (?, ?, 'booking', 'Booking')").run(form, site('main'));
    const id = msg('main', { fields: { phone: '555' } });
    t.sql.prepare('UPDATE messages SET form_uuid = ? WHERE message_uuid = ?').run(form, id);
    msg('main');
    expect((await t.call('GET', '/api/inbox/messages?form=booking')).body.items).toHaveLength(1);
    const one = await t.call('GET', `/api/inbox/messages/${id}`);
    expect(one.body.item).toMatchObject({ body: 'Hello <b>there</b>', fields: { phone: '555' }, form: 'booking' });
    expect((await t.call('GET', `/api/inbox/messages/${uuidv7()}`)).status).toBe(404);
  });

  it('sets status with an audit row; stale version is 409', async () => {
    const t = setup();
    const id = seedMessages(t).msg('main');
    const r = await t.call('PATCH', `/api/inbox/messages/${id}`, { row_version: 1, status: 'read' });
    expect(r.body.item).toMatchObject({ status: 'read', row_version: 2 });
    expect(t.one("SELECT count(*) n FROM audit_log WHERE action_code = 'inbox.set_status'").n).toBe(1);
    expect((await t.call('PATCH', `/api/inbox/messages/${id}`, { row_version: 1, status: 'archived' })).status).toBe(409);
    expect((await t.call('PATCH', `/api/inbox/messages/${id}`, { row_version: 2, status: 'weird' })).status).toBe(422);
  });

  it('counts new messages and signups of the last 7 days, test excluded', async () => {
    const t = setup();
    const { msg, site } = seedMessages(t);
    msg('main');
    msg('main', { status: 'read' });
    msg('talent');
    msg('main', { test: 1 });
    const old = msg('main');
    t.sql.prepare("UPDATE messages SET created_at_utc = '2020-01-01T00:00:00.000Z', row_version = row_version WHERE message_uuid = ?").run(old);
    const sg = (email: string, test = 0) => t.sql.prepare('INSERT INTO signups (signup_uuid, site_key, email, is_test) VALUES (?,?,?,?)').run(uuidv7(), site('main'), email, test);
    sg('a@example.org');
    sg('b@example.org');
    sg('t@example.org', 1);
    const c = await t.call('GET', '/api/inbox/counts');
    expect(c.body.new_messages_7d).toEqual({ total: 2, by_site: { main: 1, talent: 1 } });
    expect(c.body.signups_7d).toEqual({ total: 2, by_site: { main: 2 } });
    expect(c.body.unhandled_messages).toBe(3);
    expect((await t.call('GET', '/api/inbox/counts?include_test=1')).body.signups_7d.total).toBe(3);
    const s = await t.call('GET', '/api/inbox/signups');
    expect(s.body.items.map((x: { email: string }) => x.email)).toEqual(['b@example.org', 'a@example.org']);
    expect((await t.call('GET', '/api/inbox/signups?include_test=1&site=main')).body.items).toHaveLength(3);
  });

  it('needs an identity', async () => {
    const t = setup();
    expect((await t.call('GET', '/api/inbox/messages', undefined, null)).status).toBe(401);
  });
});

describe('email outbox', () => {
  it('sendEmail writes a queued outbox row when no provider is configured; the list shows it', async () => {
    const t = setup();
    const r = await sendEmail(t.env, { to: 'ana@example.org', subject: 'Hi\nthere', text: 'Body', site: 'main', template: 'welcome', isTest: true });
    expect(r).toMatchObject({ ok: true, delivered: 'outbox' });
    expect(t.one('SELECT subject, status_code s, is_test, site_key FROM email_outbox')).toMatchObject({ subject: 'Hi there', s: 'queued', is_test: 1, site_key: 1 });
    const l = await t.call('GET', '/api/email/outbox');
    expect(l.body).toMatchObject({ provider: null, items: [{ to_address: 'ana@example.org', status: 'queued', site: 'main', is_test: true }] });
    expect((await t.call('GET', '/api/email/outbox?status=sent')).body.items).toHaveLength(0);
    expect((await t.call('GET', '/api/email/outbox?status=x')).status).toBe(422);
  });
  it('rejects bad addresses and empty subjects without writing', async () => {
    const t = setup();
    expect(await sendEmail(t.env, { to: 'nope', subject: 's', text: 't' })).toMatchObject({ ok: false, delivered: 'rejected' });
    expect(await sendEmail(t.env, { to: 'a@b.co', subject: '  ', text: 't' })).toMatchObject({ ok: false, error: 'empty_subject' });
    expect(t.one('SELECT count(*) n FROM email_outbox').n).toBe(0);
  });
});
