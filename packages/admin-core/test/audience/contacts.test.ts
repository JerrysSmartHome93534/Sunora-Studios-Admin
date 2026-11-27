import { describe, expect, it } from 'vitest';
import { linkedinTable, parseCsv } from '@tpl/core/csv';
import { uuidv7 } from '@tpl/core/ids';
import { importRows, normalizeIdentity } from '../../src/modules/audience/contacts.ts';
import { sha256Hex } from '../../src/modules/audience/util.ts';
import { setup } from './harness.ts';

type T = ReturnType<typeof setup>;
const mk = async (t: T, name: string, email?: string) => (await t.call('POST', '/api/contacts', { display_name: name, identities: email ? [{ channel: 'email', value: email }] : [] })).body.item as Record<string, any>;

describe('csv parser', () => {
  it('handles BOM, quotes, doubled quotes, commas and line breaks in fields, CRLF, blank lines', () => {
    const text = '﻿Name,Note\r\n"Smith, Ana","said ""hi""\nthere"\r\n\r\nBob,plain\r\n';
    expect(parseCsv(text)).toEqual([['Name', 'Note'], ['Smith, Ana', 'said "hi"\nthere'], ['Bob', 'plain']]);
    expect(parseCsv('a,b')).toEqual([['a', 'b']]);
  });
  it('finds the LinkedIn header below the note lines', () => {
    const rows = parseCsv('Notes:\n"When exporting, blah"\n\nFirst Name,Last Name,URL,Email Address,Company,Position,Connected On\nAna,Ruiz,https://www.linkedin.com/in/ana-ruiz/,,Acme,CEO,01 Jan 2024\n');
    const t = linkedinTable(rows);
    expect(t.header[0]).toBe('First Name');
    expect(t.rows).toHaveLength(1);
    expect(linkedinTable([['x', 'y']]).header).toEqual(['x', 'y']);
  });
  it('importRows maps LinkedIn and generic headers', () => {
    const li = importRows('Note\nFirst Name,Last Name,URL,Email Address,Company,Position\nAna,Ruiz,https://linkedin.com/in/ana,ana@x.org,Acme,CEO', 'linkedin');
    expect(li.payloads[0]).toMatchObject({ name: 'Ana Ruiz', linkedin: 'https://linkedin.com/in/ana', email: 'ana@x.org', company: 'Acme', position: 'CEO', format: 'linkedin' });
    const g = importRows('Full Name,E-mail,Phone\nBo,bo@x.org,555', 'generic');
    expect(g.recognized).toEqual(['name', 'email', 'phone']);
    expect(importRows('foo,bar\n1,2', 'generic').recognized).toEqual([]);
  });
});

describe('identity normalisation', () => {
  it('normalizes every channel', () => {
    expect(normalizeIdentity('email', ' Ana@Example.ORG ')).toBe('ana@example.org');
    expect(normalizeIdentity('email', 'nope')).toBeNull();
    expect(normalizeIdentity('instagram', '@Ana.Ruiz')).toBe('ana.ruiz');
    expect(normalizeIdentity('instagram', 'https://www.instagram.com/ana.ruiz/?hl=en')).toBe('ana.ruiz');
    expect(normalizeIdentity('tiktok', 'https://www.tiktok.com/@ana')).toBe('ana');
    expect(normalizeIdentity('linkedin', 'https://www.linkedin.com/in/Ana-Ruiz/')).toBe('ana-ruiz');
    expect(normalizeIdentity('phone', '+1 (555) 010-9999')).toBe('+15550109999');
    expect(normalizeIdentity('phone', '12')).toBeNull();
    expect(normalizeIdentity('website', 'https://www.Example.com/')).toBe('example.com');
  });
});

describe('contacts CRUD', () => {
  it('creates with identities and consent, reads, lists with search, updates with version check', async () => {
    const t = setup();
    const r = await t.call('POST', '/api/contacts', { display_name: 'Ana Ruiz', lifecycle_code: 'lead', identities: [{ channel: 'email', value: 'Ana@Example.org' }, { channel: 'instagram', value: '@ana' }], consent_channels: ['email'] });
    expect(r.status).toBe(201);
    const c = r.body.item;
    expect(c.identities.map((i: { normalized: string }) => i.normalized)).toEqual(['ana@example.org', 'ana']);
    expect(c.consent).toMatchObject([{ channel: 'email', basis: 'manual_note' }]);
    await mk(t, 'Bob Stone', 'bob@example.org');
    const byName = await t.call('GET', '/api/contacts?q=ruiz');
    expect(byName.body.items).toMatchObject([{ display_name: 'Ana Ruiz', email: 'ana@example.org' }]);
    expect((await t.call('GET', '/api/contacts?q=bob@exa')).body.items).toHaveLength(1);
    expect((await t.call('GET', '/api/contacts?lifecycle=lead')).body.items).toHaveLength(1);
    const p1 = await t.call('GET', '/api/contacts?limit=1');
    expect(p1.body.next_cursor).toBeTruthy();
    expect((await t.call('GET', `/api/contacts?limit=1&cursor=${encodeURIComponent(p1.body.next_cursor)}`)).body.items).toHaveLength(1);
    const u = await t.call('PATCH', `/api/contacts/${c.uuid}`, { row_version: 1, notes: 'met at fair', lifecycle_code: 'client' });
    expect(u.body.item).toMatchObject({ notes: 'met at fair', lifecycle_code: 'client', row_version: 2 });
    expect((await t.call('PATCH', `/api/contacts/${c.uuid}`, { row_version: 1, notes: 'x' })).status).toBe(409);
  });

  it('refuses duplicate identities (naming the owner), bad values and suppressed emails', async () => {
    const t = setup();
    const a = await mk(t, 'Ana', 'ana@example.org');
    const dup = await t.call('POST', '/api/contacts', { display_name: 'Other', identities: [{ channel: 'email', value: 'ANA@example.org' }] });
    expect(dup.status).toBe(409);
    expect(dup.body).toMatchObject({ error: 'identity_exists', contact_uuid: a.uuid });
    expect((await t.call('POST', '/api/contacts', { display_name: 'X', identities: [{ channel: 'email', value: 'nope' }] })).body).toMatchObject({ error: 'invalid_identity', channel: 'email' });
    expect((await t.call('POST', '/api/contacts', {})).status).toBe(422);
    await t.call('POST', '/api/contacts/suppression', { email: 'Blocked@example.org', reason: 'unsubscribe' });
    expect((await t.call('POST', '/api/contacts', { display_name: 'B', identities: [{ channel: 'email', value: 'blocked@example.org' }] })).body.error).toBe('suppressed');
    expect((await t.call('GET', '/api/contacts/suppression?email=blocked@example.org')).body.suppressed).toBe(true);
    expect((await t.call('GET', '/api/contacts/suppression?email=free@example.org')).body.suppressed).toBe(false);
    const list = (await t.call('GET', '/api/contacts/suppression')).body.items;
    expect(list).toEqual([expect.objectContaining({ hash: await sha256Hex('blocked@example.org'), reason: 'unsubscribe' })]);
    const more = await t.call('POST', `/api/contacts/${a.uuid}/identities`, { channel: 'linkedin', value: 'https://linkedin.com/in/ana' });
    expect(more.status).toBe(201);
    expect(more.body.item.identities).toHaveLength(2);
  });
});

describe('duplicates queue', () => {
  const queue = (t: T, a: string, b: string) => {
    const keys = [a, b].map((u) => t.one<{ k: number }>('SELECT contact_key k FROM contact WHERE contact_uuid = ?', u).k).sort((x, y) => x - y);
    const id = uuidv7();
    t.sql.prepare("INSERT INTO contact_match_queue (contact_match_queue_uuid, contact_key_a, contact_key_b, reason_text, score) VALUES (?,?,?,'same_name',0.6)").run(id, keys[0], keys[1]);
    return id;
  };
  it('merge moves identities to the survivor and marks the loser merged; keep leaves both', async () => {
    const t = setup();
    const a = await mk(t, 'Ana', 'ana@example.org');
    const b = await mk(t, 'Ana R', 'ana.r@example.org');
    const q = queue(t, a.uuid, b.uuid);
    const list = await t.call('GET', '/api/contacts/duplicates');
    expect(list.body.items).toMatchObject([{ uuid: q, a_name: 'Ana', b_name: 'Ana R', status: 'open' }]);
    const m = await t.call('POST', `/api/contacts/duplicates/${q}/decide`, { decision: 'merge', survivor: 'a', row_version: 1 });
    expect(m.body).toMatchObject({ status: 'merged', survivor: a.uuid, merged: b.uuid });
    const surv = (await t.call('GET', `/api/contacts/${a.uuid}`)).body.item;
    expect(surv.identities).toHaveLength(2);
    expect(surv.merged_from).toEqual([b.uuid]);
    expect((await t.call('GET', `/api/contacts/${b.uuid}`)).body.item.merged_into).toBe(a.uuid);
    expect((await t.call('GET', '/api/contacts')).body.items).toHaveLength(1);
    expect((await t.call('POST', `/api/contacts/duplicates/${q}/decide`, { decision: 'keep' })).body.error).toBe('already_decided');
    expect(t.one("SELECT status_code s, decided_by d FROM contact_match_queue").s).toBe('merged');
  });
  it('merge with a stale version fails and changes nothing; keep marks kept_separate', async () => {
    const t = setup();
    const a = await mk(t, 'Ana', 'ana@example.org');
    const b = await mk(t, 'Ana R', 'ana.r@example.org');
    const q = queue(t, a.uuid, b.uuid);
    const bad = await t.call('POST', `/api/contacts/duplicates/${q}/decide`, { decision: 'merge', survivor: 'a', row_version: 5 });
    expect(bad.status).toBe(409);
    expect(t.one('SELECT count(*) n FROM contact_identity WHERE contact_key = ?', t.one('SELECT contact_key k FROM contact WHERE contact_uuid = ?', a.uuid).k).n).toBe(1);
    expect((await t.call('POST', `/api/contacts/duplicates/${q}/decide`, { decision: 'keep' })).body.status).toBe('kept_separate');
    expect((await t.call('GET', '/api/contacts/duplicates')).body.items).toHaveLength(0);
  });
});

describe('CSV import', () => {
  const csv = '﻿Name,Email,Company\r\n"Ruiz, Ana",Ana@Example.org,"Acme ""Co"""\r\nBob Stone,,\r\n,,\r\nBad Mail,not-an-email,\r\n';
  it('stages then commits: quotes, commas, BOM; errors reported; touches, consent and identities written', async () => {
    const t = setup();
    const s = await t.call('POST', '/api/contacts/import', { csv, format: 'generic' });
    expect(s.status).toBe(201);
    expect(s.body).toMatchObject({ total: 4, pending: 2, errors: 2 });
    const batch = s.body.batch_uuid as string;
    const st = await t.call('GET', `/api/contacts/import/${batch}`);
    expect(st.body.counts).toEqual({ pending: 2, error: 2 });
    expect(st.body.issues).toMatchObject([{ row_number: 3, status: 'error', message: 'empty_row' }, { row_number: 4, status: 'error', message: 'invalid_email' }]);
    const c = await t.call('POST', `/api/contacts/import/${batch}/commit`);
    expect(c.body).toEqual({ ok: true, promoted: 2, skipped: 0, remaining: 0 });
    const ana = t.one('SELECT contact_key k, display_name, notes FROM contact WHERE display_name = ?', 'Ruiz, Ana');
    expect(ana.notes).toBe('Acme "Co"');
    expect(t.one('SELECT value_normalized v, source_code s FROM contact_identity WHERE contact_key = ?', ana.k)).toEqual({ v: 'ana@example.org', s: 'import_csv' });
    expect(t.one("SELECT basis_code b FROM contact_consent_log WHERE contact_key = ?", ana.k).b).toBe('imported_connection');
    expect(t.one("SELECT touch_code t, source_table s FROM contact_touch_log WHERE contact_key = ?", ana.k)).toEqual({ t: 'import', s: 'contact_import_staging' });
    expect((await t.call('POST', `/api/contacts/import/${batch}/commit`)).body.promoted).toBe(0);
    expect((await t.call('DELETE', `/api/contacts/import/${batch}`)).body.ok).toBe(true);
    expect((await t.call('GET', `/api/contacts/import/${batch}`)).status).toBe(404);
  });

  it('LinkedIn export with note lines; skips existing and suppressed; queues same-name duplicates', async () => {
    const t = setup();
    await mk(t, 'Ana Ruiz', 'ana@example.org');
    await t.call('POST', '/api/contacts/suppression', { email: 'gone@example.org' });
    const li = 'Notes:\n"Exported, by LinkedIn"\n\nFirst Name,Last Name,URL,Email Address,Company,Position,Connected On\n' +
      'Ana,Ruiz,https://www.linkedin.com/in/ana-ruiz/,ana@example.org,Acme,CEO,01 Jan 2024\n' +
      'Gone,Person,https://www.linkedin.com/in/gone/,gone@example.org,,,\n' +
      'Ana,Ruiz,https://www.linkedin.com/in/ana-r-2/,,Beta,CTO,02 Jan 2024\n';
    const s = await t.call('POST', '/api/contacts/import?format=linkedin', li);
    expect(s.body).toMatchObject({ total: 3, pending: 3 });
    const c = await t.call('POST', `/api/contacts/import/${s.body.batch_uuid}/commit`);
    expect(c.body).toMatchObject({ promoted: 1, skipped: 2 });
    const st = await t.call('GET', `/api/contacts/import/${s.body.batch_uuid}`);
    expect(st.body.issues.map((i: { message: string }) => i.message).sort()).toEqual(['exists', 'suppressed']);
    expect(t.one("SELECT lifecycle_code l, notes n FROM contact WHERE notes LIKE 'CTO%'")).toEqual({ l: 'other', n: 'CTO at Beta' });
    expect(t.one("SELECT source_code s FROM contact_identity WHERE value_normalized = 'ana-r-2'").s).toBe('import_linkedin');
    expect((await t.call('GET', '/api/contacts/duplicates')).body.items).toMatchObject([{ reason: 'same_name', status: 'open' }]);
  });

  it('refuses unknown columns, empty files and oversize row counts', async () => {
    const t = setup();
    expect((await t.call('POST', '/api/contacts/import', { csv: 'foo,bar\n1,2' })).body.error).toBe('no_known_columns');
    expect((await t.call('POST', '/api/contacts/import', { csv: 'Name,Email\n' })).body.error).toBe('no_rows');
    const big = `Name\n${Array.from({ length: 2001 }, (_, i) => `n${i}`).join('\n')}`;
    expect((await t.call('POST', '/api/contacts/import', { csv: big })).status).toBe(413);
    expect(t.one('SELECT count(*) n FROM contact_import_staging').n).toBe(0);
  });
});

describe('erasure', () => {
  function world(t: T) {
    const main = t.one<{ k: number }>("SELECT site_key k FROM site_catalog WHERE site_code = 'main'").k;
    return (async () => {
      const c = await t.call('POST', '/api/contacts', { display_name: 'Ana Ruiz', notes: 'VIP', identities: [{ channel: 'email', value: 'ana@example.org' }, { channel: 'instagram', value: 'ana' }], consent_channels: ['email'] });
      const key = t.one<{ k: number }>('SELECT contact_key k FROM contact WHERE contact_uuid = ?', c.body.item.uuid).k;
      const mid = uuidv7();
      t.sql.prepare('INSERT INTO messages (message_uuid, site_key, name, email, body, fields_json) VALUES (?,?,?,?,?,?)').run(mid, main, 'Ana Ruiz', 'ANA@example.org', 'my private note', '{"phone":"555"}');
      const other = uuidv7();
      t.sql.prepare('INSERT INTO messages (message_uuid, site_key, name, email, body) VALUES (?,?,?,?,?)').run(other, main, 'Zed', 'zed@example.org', 'unrelated');
      t.sql.prepare('INSERT INTO signups (signup_uuid, site_key, email) VALUES (?,?,?)').run(uuidv7(), main, 'ana@example.org');
      t.sql.prepare('INSERT INTO signups (signup_uuid, site_key, email) VALUES (?,?,?)').run(uuidv7(), main, 'zed@example.org');
      const mk2 = t.one<{ k: number }>('SELECT message_key k FROM messages WHERE message_uuid = ?', mid).k;
      t.sql.prepare("INSERT INTO contact_touch_log (contact_key, touch_code, source_table, source_key, occurred_at_utc) VALUES (?, 'message', 'messages', ?, '2026-01-01T00:00:00.000Z')").run(key, mk2);
      return { uuid: c.body.item.uuid as string, key, mid, other };
    })();
  }

  it('removes identities, notes and touches, blanks messages and signups, keeps the suppression hash and consent proof', async () => {
    const t = setup();
    const w = await world(t);
    const r = await t.call('POST', `/api/contacts/${w.uuid}/erase`, { row_version: 1, confirm: true });
    expect(r.body).toMatchObject({ ok: true, suppressed_emails: 1, messages_blanked: true });
    expect(t.one('SELECT count(*) n FROM contact_identity WHERE contact_key = ?', w.key).n).toBe(0);
    expect(t.one('SELECT count(*) n FROM contact_touch_log WHERE contact_key = ?', w.key).n).toBe(0);
    expect(t.one('SELECT display_name d, notes n, deleted_at_utc x FROM contact WHERE contact_key = ?', w.key)).toMatchObject({ d: '', n: '', x: expect.any(String) });
    expect(t.one('SELECT name, email, body, fields_json f, erased_at_utc e FROM messages WHERE message_uuid = ?', w.mid)).toMatchObject({ name: '', email: '', body: '', f: '{}', e: expect.any(String) });
    expect(t.one('SELECT body, erased_at_utc e FROM messages WHERE message_uuid = ?', w.other)).toEqual({ body: 'unrelated', e: null });
    expect(t.all('SELECT email, erased_at_utc e FROM signups ORDER BY signup_key').map((s) => [s.email, s.e !== null])).toEqual([['', true], ['zed@example.org', false]]);
    expect(t.one('SELECT reason_code r FROM contact_suppression WHERE email_hash_sha256 = ?', await sha256Hex('ana@example.org')).r).toBe('erasure');
    expect(t.all('SELECT basis_code b FROM contact_consent_log WHERE contact_key = ? ORDER BY contact_consent_log_key', w.key).map((x) => x.b)).toContain('withdrawn');
    expect(t.one("SELECT count(*) n FROM meta WHERE meta_code = 'erasure_contact_key'").n).toBe(0);
    expect(JSON.stringify(t.all("SELECT detail_json FROM audit_log WHERE action_code = 'contacts.erase'"))).not.toContain('ana@');
    expect((await t.call('GET', `/api/contacts/${w.uuid}`)).status).toBe(404);
    expect((await t.call('GET', '/api/contacts')).body.items).toHaveLength(0);
    // The erased person cannot be re-added.
    expect((await t.call('POST', '/api/contacts', { display_name: 'Again', identities: [{ channel: 'email', value: 'ana@example.org' }] })).body.error).toBe('suppressed');
  });

  it('is all or nothing: a stale version changes nothing and leaves the gate closed', async () => {
    const t = setup();
    const w = await world(t);
    const r = await t.call('POST', `/api/contacts/${w.uuid}/erase`, { row_version: 9, confirm: true });
    expect(r.status).toBe(409);
    expect(t.one('SELECT count(*) n FROM contact_identity WHERE contact_key = ?', w.key).n).toBe(2);
    expect(t.one('SELECT body FROM messages WHERE message_uuid = ?', w.mid).body).toBe('my private note');
    expect(t.one('SELECT count(*) n FROM contact_suppression').n).toBe(0);
    expect(t.one("SELECT count(*) n FROM meta WHERE meta_code = 'erasure_contact_key'").n).toBe(0);
    expect((await t.call('POST', `/api/contacts/${w.uuid}/erase`, { row_version: 1 })).status).toBe(422);
  });

  it('with ERASE_MESSAGES=0 only the contact data goes; messages stay', async () => {
    const t = setup({ ERASE_MESSAGES: '0' });
    const w = await world(t);
    await t.call('POST', `/api/contacts/${w.uuid}/erase`, { row_version: 1, confirm: true });
    expect(t.one('SELECT body, email FROM messages WHERE message_uuid = ?', w.mid)).toEqual({ body: 'my private note', email: 'ANA@example.org' });
    expect(t.one('SELECT count(*) n FROM contact_identity WHERE contact_key = ?', w.key).n).toBe(0);
    expect(t.one('SELECT count(*) n FROM contact_suppression').n).toBe(1);
  });
});
