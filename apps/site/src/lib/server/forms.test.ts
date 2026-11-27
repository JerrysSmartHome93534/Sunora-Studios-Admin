import { describe, expect, it, vi } from 'vitest';
import { fakeRateLimit } from '@tpl/admin-core/auth/ratelimit';
import { pageOf, respOf, world } from './test-world.ts';

const FORM = '019a0000-0000-7000-8000-000000000501';
const fields = [
  { name: 'name', type: 'text', label_json: { en: 'Name' }, required: true },
  { name: 'email', type: 'email', label_json: { en: 'Email' }, required: true },
  { name: 'message', type: 'textarea', label_json: { en: 'Message' }, required: true },
  { name: 'topic', type: 'select', label_json: { en: 'Topic' }, options: [{ value: 'a' }, { value: 'b' }] },
];
const ok = () => new Response(JSON.stringify({ success: true }), { status: 200 });

async function withForm(over = {}, settings: Record<string, unknown> = { turnstile: true, notify_to: 'owner@example.test' }) {
  const w = await world({ TURNSTILE_SECRET: 'ts-secret', TURNSTILE_SITEKEY: 'site-key', ...over });
  w.t.sql.prepare("INSERT INTO form_definition (form_definition_uuid, site_key, form_code, display, fields_json, settings_json) VALUES (?, (SELECT site_key FROM site_catalog WHERE site_code = 'main'), 'contact', 'Contact', ?, ?)").run(FORM, JSON.stringify(fields), JSON.stringify(settings));
  return w;
}
const post = (w: Awaited<ReturnType<typeof withForm>>, body: unknown, init: RequestInit = {}, host = 'main.localhost', deps = {}) =>
  w.get(`/api/forms/${FORM}`, host, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.7', ...(init.headers as object) }, body: JSON.stringify(body), ...init }, deps);
const good = { name: 'Ana', email: 'ana@example.test', message: 'Hello there', 'cf-turnstile-response': 'tok' };
const rows = (w: Awaited<ReturnType<typeof withForm>>) => w.t.q<Record<string, unknown>>('SELECT * FROM messages ORDER BY message_key');

describe('form submissions', () => {
  it('stores the message, maps name/email/message, keeps other fields, and queues the notification', async () => {
    const w = await withForm();
    const f = vi.fn(async () => ok());
    const res = respOf(await post(w, { ...good, topic: 'b' }, {}, 'main.localhost', { fetch: f }));
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await res.json()).toMatchObject({ ok: true });
    const [row] = rows(w);
    expect(row).toMatchObject({ name: 'Ana', email: 'ana@example.test', body: 'Hello there', form_uuid: FORM, is_test: 0, status_code: 'new', modified_by: 'public' });
    expect(JSON.parse(row!.fields_json as string)).toEqual({ topic: 'b' });
    expect(w.t.q('SELECT * FROM email_outbox WHERE to_address = ?', 'owner@example.test')).toHaveLength(1);
    // Turnstile was asked with the secret, the token and the visitor IP
    const body = (f.mock.calls[0] as unknown as [string, { body: URLSearchParams }])[1].body;
    expect([body.get('secret'), body.get('response'), body.get('remoteip')]).toEqual(['ts-secret', 'tok', '198.51.100.7']);
  });

  it('fails closed on Turnstile: missing token, rejected token, network error, missing secret all write nothing', async () => {
    const w = await withForm({ FORMS: fakeRateLimit(50) });
    const deny = vi.fn(async () => new Response(JSON.stringify({ success: false, 'error-codes': ['invalid-input-response'] }), { status: 200 }));
    const { 'cf-turnstile-response': _t, ...noToken } = good;
    for (const [payload, fetchImpl] of [
      [noToken, vi.fn(async () => ok())],
      [good, deny],
      [good, vi.fn(async () => { throw new Error('down'); })],
      [good, vi.fn(async () => new Response('x', { status: 500 }))],
    ] as const) {
      const r = respOf(await post(w, payload, {}, 'main.localhost', { fetch: fetchImpl }));
      expect(r.status).toBe(403);
      expect(await r.json()).toEqual({ ok: false, error: 'turnstile_failed' });
    }
    expect(rows(w)).toEqual([]);
    const noSecret = await withForm({ TURNSTILE_SECRET: undefined });
    expect(respOf(await post(noSecret, good, {}, 'main.localhost', { fetch: async () => ok() })).status).toBe(403);
    expect(rows(noSecret)).toEqual([]);
  });

  it('a form with turnstile off needs no token', async () => {
    const w = await withForm({}, { turnstile: false });
    expect(respOf(await post(w, { name: 'A', email: 'a@example.test', message: 'm' })).status).toBe(201);
  });

  it('validation errors are field codes; unknown fields, bad email and bad options are refused; nothing is written', async () => {
    const w = await withForm();
    const f = async () => ok();
    const r = respOf(await post(w, { ...good, email: 'nope', name: '', topic: 'zzz', extra: 'x' }, {}, 'main.localhost', { fetch: f }));
    expect(r.status).toBe(422);
    expect(await r.json()).toEqual({ ok: false, error: 'invalid', errors: { name: 'required', email: 'invalid_email', topic: 'invalid_option', extra: 'unknown_field' } });
    expect(rows(w)).toEqual([]);
    expect(respOf(await post(w, ['not', 'an', 'object'], {}, 'main.localhost', { fetch: f })).status).toBe(400);
    expect(respOf(await w.get(`/api/forms/${FORM}`, 'main.localhost', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'hi' })).status).toBe(400);
  });

  it('unknown form, form of another site, wrong method, cross-origin post and an oversized body are refused', async () => {
    const w = await withForm();
    const f = async () => ok();
    expect(respOf(await w.get('/api/forms/019a0000-0000-7000-8000-0000000000ff', 'main.localhost', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }, { fetch: f })).status).toBe(404);
    expect(respOf(await post(w, good, {}, 'talent.localhost', { fetch: f })).status).toBe(404);
    expect(respOf(await post(w, good, { headers: { origin: 'https://evil.example', 'content-type': 'application/json' } }, 'main.localhost', { fetch: f })).status).toBe(403);
    expect(respOf(await post(w, good, { headers: { origin: 'http://main.localhost', 'content-type': 'application/json' } }, 'main.localhost', { fetch: f })).status).toBe(201);
    const big = respOf(await w.get(`/api/forms/${FORM}`, 'main.localhost', { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': '999999' }, body: '{}' }));
    expect(big.status).toBe(400);
    expect(respOf(await w.get(`/api/forms/${FORM}`, 'main.localhost', { method: 'PUT' })).status).toBe(405);
  });

  it('multipart without a Content-Length is capped by its real size', async () => {
    const w = await withForm({ FORMS: fakeRateLimit(50) });
    const fd = new FormData();
    fd.set('name', 'A');
    fd.set('message', 'x'.repeat(70 * 1024));
    expect(respOf(await w.get(`/api/forms/${FORM}`, 'main.localhost', { method: 'POST', body: fd }, { fetch: async () => ok() })).status).toBe(400);
  });

  it('rate limits per hashed IP, never passing the address to the limiter; refuses without a salt', async () => {
    const w = await withForm({ FORMS: fakeRateLimit(2) });
    const f = async () => ok();
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push(respOf(await post(w, good, {}, 'main.localhost', { fetch: f })).status);
    expect(codes).toEqual([201, 201, 429, 429]);
    // another visitor has their own bucket
    expect(respOf(await post(w, good, { headers: { 'cf-connecting-ip': '198.51.100.8', 'content-type': 'application/json' } }, 'main.localhost', { fetch: f })).status).toBe(201);
    const keys = (w.env.FORMS as unknown as { calls: string[] }).calls;
    expect(new Set(keys).size).toBe(2);
    expect(keys.every((k) => /^form:[0-9a-f]{32}$/.test(k))).toBe(true);
    expect(keys.join()).not.toContain('198.51.100');
    expect(rows(w)).toHaveLength(3);
    const bare = await withForm({ RATE_SALT: undefined });
    expect(respOf(await post(bare, good, {}, 'main.localhost', { fetch: f })).status).toBe(503);
  });

  it('a post to a preview host writes is_test = 1 (message and notification)', async () => {
    const w = await withForm();
    w.t.sql.prepare("UPDATE site_catalog SET hosts_preview = '[\"stage.main.test\"]' WHERE site_code = 'main'").run();
    const { resetSiteCache } = await import('./site.ts');
    resetSiteCache();
    const f = async () => ok();
    expect(respOf(await post(w, good, {}, 'stage.main.test', { fetch: f })).status).toBe(201);
    expect(respOf(await post(w, good, {}, 'main.localhost', { fetch: f })).status).toBe(201);
    expect(rows(w).map((r) => r.is_test)).toEqual([1, 0]);
    expect(w.t.q('SELECT is_test FROM email_outbox ORDER BY email_outbox_key').map((r) => (r as { is_test: number }).is_test)).toEqual([1, 0]);
  });

  it('a plain browser post (no JavaScript) redirects back with ?sent=1 or ?error=1, and the page shows the result', async () => {
    const w = await withForm({}, { turnstile: false });
    const page = await w.publish('page', 'Contact', { slug: 'contact', data: { blocks: [{ type: 'form', form_uuid: FORM }] } });
    const formPost = (data: Record<string, string>) =>
      w.get(`/api/forms/${FORM}`, 'main.localhost', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', referer: 'http://main.localhost/contact/', origin: 'http://main.localhost' }, body: new URLSearchParams(data).toString() });
    const sent = respOf(await formPost({ name: 'Ana', email: 'ana@example.test', message: 'Hi' }));
    expect([sent.status, sent.headers.get('location')]).toEqual([303, '/contact/?sent=1']);
    const bad = respOf(await formPost({ name: '', email: 'x', message: '' }));
    expect([bad.status, bad.headers.get('location')]).toEqual([303, '/contact/?error=1']);
    expect(rows(w)).toHaveLength(1);
    const shown = pageOf(await w.get('/contact/?sent=1'));
    expect(shown.built.view.chrome.formResult).toBe('sent');
    expect(shown.cache).toBe(false);
    expect(pageOf(await w.get('/contact/?error=1')).built.view.chrome.formResult).toBe('error');
    // a referer on another host never becomes the redirect target
    const away = respOf(await w.get(`/api/forms/${FORM}`, 'main.localhost', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', referer: 'https://evil.example/x' }, body: new URLSearchParams({ name: 'A', email: 'a@example.test', message: 'm' }).toString() }));
    expect(away.headers.get('location')).toBe('/?sent=1');
    expect(page.path).toBe('/contact/');
  });

  it('the Turnstile widget (and its CSP allowance) appears only when the key and secret are set and the page has a form', async () => {
    const w = await withForm();
    await w.publish('page', 'Contact', { slug: 'contact', data: { blocks: [{ type: 'form', form_uuid: FORM }] } });
    await w.publish('page', 'Plain', { slug: 'plain' });
    const withWidget = pageOf(await w.get('/contact/'));
    expect(withWidget.built.view.chrome.turnstileSiteKey).toBe('site-key');
    expect(withWidget.headers.get('content-security-policy')).toContain('script-src \'self\' https://challenges.cloudflare.com');
    expect(withWidget.headers.get('content-security-policy')).toContain('frame-src https://challenges.cloudflare.com');
    const plain = pageOf(await w.get('/plain/'));
    expect(plain.built.view.chrome.turnstileSiteKey).toBe('');
    expect(plain.headers.get('content-security-policy')).not.toContain('challenges.cloudflare.com');
    const off = await withForm({ TURNSTILE_SITEKEY: undefined });
    await off.publish('page', 'Contact', { slug: 'contact', data: { blocks: [{ type: 'form', form_uuid: FORM }] } });
    expect(pageOf(await off.get('/contact/')).built.view.chrome.turnstileSiteKey).toBe('');
  });
});
