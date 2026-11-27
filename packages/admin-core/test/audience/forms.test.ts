import { describe, expect, it, vi } from 'vitest';
import { fieldSpec, validateSubmission, verifyTurnstile, type FormDef } from '../../src/modules/audience/forms.ts';
import { setup } from './harness.ts';

const fields = [
  { name: 'name', type: 'text', label_json: { en: 'Name' }, required: true },
  { name: 'email', type: 'email', label_json: { en: 'Email' }, required: true },
  { name: 'topic', type: 'select', label_json: { en: 'Topic' }, options: [{ value: 'booking' }, { value: 'press' }] },
  { name: 'message', type: 'textarea', label_json: { en: 'Message' }, required: true, max_length: 50 },
  { name: 'agree', type: 'checkbox', label_json: { en: 'Agree' }, required: true },
];

describe('forms CRUD', () => {
  it('creates, reads, lists, updates (versioned) and soft-deletes a form', async () => {
    const t = setup();
    const c = await t.call('POST', '/api/forms', { site: 'main', form_code: 'contact', display: 'Contact', fields });
    expect(c.status).toBe(201);
    expect(c.body.item).toMatchObject({ site_code: 'main', form_code: 'contact', settings: { turnstile: true }, row_version: 1 });
    expect(c.body.item.fields[0]).toMatchObject({ name: 'name', required: true });
    const id = c.body.item.uuid as string;
    expect((await t.call('POST', '/api/forms', { site: 'main', form_code: 'contact', display: 'Dup', fields })).status).toBe(409);
    expect((await t.call('GET', '/api/forms?site=talent')).body.items).toHaveLength(0);
    expect((await t.call('GET', '/api/forms')).body.items).toHaveLength(1);
    const u = await t.call('PATCH', `/api/forms/${id}`, { row_version: 1, display: 'Contact us', settings: { turnstile: false } });
    expect(u.body.item).toMatchObject({ display: 'Contact us', settings: { turnstile: false }, row_version: 2 });
    expect((await t.call('PATCH', `/api/forms/${id}`, { row_version: 1, display: 'x' })).status).toBe(409);
    expect((await t.call('DELETE', `/api/forms/${id}?row_version=2`)).body.ok).toBe(true);
    expect((await t.call('GET', '/api/forms')).body.items).toHaveLength(0);
    expect((await t.call('GET', '/api/forms?deleted=1')).body.items).toHaveLength(1);
    expect(t.one("SELECT count(*) n FROM audit_log WHERE action_code LIKE 'forms.%'").n).toBe(3);
    // editing or removing a form clears the pages that carry it (the site Worker tags them form:<uuid>)
    const jobs = t.all<{ cache_tags_json: string }>('SELECT cache_tags_json FROM purge_job ORDER BY purge_job_key').map((j) => JSON.parse(j.cache_tags_json));
    expect(jobs).toEqual([[`form:${id}`], [`form:${id}`]]);
  });

  it('refuses bad field specs with 422', async () => {
    const t = setup();
    const post = (f: unknown) => t.call('POST', '/api/forms', { site: 'main', form_code: 'x', display: 'X', fields: f });
    expect((await post([{ name: 'a', type: 'select', label_json: { en: 'A' } }])).status).toBe(422);
    expect((await post([{ name: 'a', type: 'text', label_json: { en: 'A' } }, { name: 'a', type: 'text', label_json: { en: 'B' } }])).status).toBe(422);
    expect((await post([{ name: 'A b', type: 'text', label_json: { en: 'A' } }])).status).toBe(422);
    expect((await post([{ name: 'a', type: 'file', label_json: { en: 'A' } }])).status).toBe(422);
    expect((await post([{ name: 'email', type: 'text', label_json: { en: 'A' } }])).status).toBe(422);
    expect((await post([{ name: 'message', type: 'text', max_length: 30000, label_json: { en: 'A' } }])).status).toBe(422);
    expect((await post([{ name: 'a', type: 'text', label_json: { en: 'A' }, evil: 1 }])).status).toBe(422);
    expect((await post([])).status).toBe(422);
    expect((await t.call('POST', '/api/forms', { site: 'nope', form_code: 'x', display: 'X', fields })).body.error).toBe('unknown_site');
  });

  it('every field type parses', () => {
    for (const type of ['text', 'email', 'textarea', 'checkbox'] as const) expect(fieldSpec.safeParse({ name: 'a', type, label_json: { en: 'A' } }).success).toBe(true);
    expect(fieldSpec.safeParse({ name: 'a', type: 'select', label_json: { en: 'A' }, options: [{ value: 'x' }] }).success).toBe(true);
  });
});

describe('validateSubmission', () => {
  const def = { fields: fields.map((f) => fieldSpec.parse(f)) } as FormDef;
  it('accepts a good payload, trims, ignores the Turnstile token field', () => {
    const r = validateSubmission(def, { name: ' Ana ', email: 'ana@example.org', topic: 'press', message: 'Hi', agree: 'on', 'cf-turnstile-response': 'tok' });
    expect(r).toEqual({ ok: true, values: { name: 'Ana', email: 'ana@example.org', topic: 'press', message: 'Hi', agree: true } });
  });
  it('reports required, invalid email, unknown option, too long, unknown keys, non-strings', () => {
    const r = validateSubmission(def, { email: 'nope', topic: 'x', message: 'y'.repeat(51), junk: '1', name: 5 });
    expect(r).toEqual({ ok: false, errors: { junk: 'unknown_field', name: 'invalid', email: 'invalid_email', topic: 'invalid_option', message: 'too_long', agree: 'required' } });
    expect(validateSubmission(def, null)).toMatchObject({ ok: false });
  });
  it('optional fields may be empty; a required checkbox must be on', () => {
    const r = validateSubmission(def, { name: 'A', email: 'a@b.co', message: 'm', agree: false });
    expect(r).toEqual({ ok: false, errors: { agree: 'required' } });
    expect(validateSubmission(def, { name: 'A', email: 'a@b.co', message: 'm', agree: 'true' })).toMatchObject({ ok: true });
  });
});

describe('verifyTurnstile (fails closed)', () => {
  const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
  it('success posts secret, token and ip to siteverify', async () => {
    const f = reply({ success: true });
    expect(await verifyTurnstile('tok', '1.2.3.4', 'sec', f as unknown as typeof fetch)).toEqual({ ok: true });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect((init.body as URLSearchParams).toString()).toBe('secret=sec&response=tok&remoteip=1.2.3.4');
  });
  it('rejected token, non-200, bad JSON, network error, missing token or secret are all not ok', async () => {
    expect(await verifyTurnstile('tok', null, 'sec', reply({ success: false, 'error-codes': ['timeout-or-duplicate'] }) as never)).toEqual({ ok: false, error: 'timeout-or-duplicate' });
    expect(await verifyTurnstile('tok', null, 'sec', reply({ success: true }, 500) as never)).toEqual({ ok: false, error: 'http_500' });
    expect(await verifyTurnstile('tok', null, 'sec', (async () => new Response('<html>', { status: 200 })) as never)).toEqual({ ok: false, error: 'network' });
    expect(await verifyTurnstile('tok', null, 'sec', (async () => { throw new Error('offline'); }) as never)).toEqual({ ok: false, error: 'network' });
    expect(await verifyTurnstile('', null, 'sec', reply({ success: true }) as never)).toEqual({ ok: false, error: 'missing_token' });
    const never = reply({ success: true });
    expect(await verifyTurnstile('tok', null, undefined, never as never)).toEqual({ ok: false, error: 'not_configured' });
    expect(never).not.toHaveBeenCalled();
  });
  it('success must be exactly true', async () => {
    expect((await verifyTurnstile('tok', null, 'sec', reply({ success: 'true' }) as never)).ok).toBe(false);
  });
});
