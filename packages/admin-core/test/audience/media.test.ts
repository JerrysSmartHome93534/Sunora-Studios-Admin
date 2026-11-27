import { describe, expect, it } from 'vitest';
import { variantPlan } from '@tpl/core/media-variants';
import { pruneUnusedVersions } from '../../src/modules/audience/media.ts';
import { file, setup } from './harness.ts';

type Env = ReturnType<typeof setup>;

function imageForm(w = 2400, h = 1200, o: { meta?: Record<string, unknown>; drop?: string; extra?: boolean; webp?: () => File } = {}) {
  const plan = variantPlan(w, h);
  const f = new FormData();
  f.set('meta', JSON.stringify({ width_px: w, height_px: h, alt: { en: 'A red door' }, variants: plan.map((p) => ({ code: p.code, width_px: p.width_px, height_px: p.height_px })), ...o.meta }));
  f.set('original', file('png', 'door.png', 'image/png'));
  for (const p of plan) if (p.code !== o.drop) f.set(p.code, p.content_type === 'image/jpeg' ? file('jpeg', `${p.code}.jpg`, 'image/jpeg') : (o.webp?.() ?? file('webp', `${p.code}.webp`, 'image/webp')));
  if (o.extra) f.set('999', file('webp', '999.webp', 'image/webp'));
  return f;
}
const upload = async (t: Env, form = imageForm()) => (await t.call('POST', '/api/media', form)).body.item as Record<string, any>;
const keys = (t: Env) => [...t.bucket.objects.keys()].sort();

describe('media upload and variant plan', () => {
  it('stores original + 640/1280/2400 + share under <uuid>/v1/ and logs it', async () => {
    const t = setup();
    const r = await t.call('POST', '/api/media', imageForm());
    expect(r.status).toBe(201);
    const id = r.body.item.media_uuid as string;
    expect(keys(t)).toEqual(['1280.webp', '2400.webp', '640.webp', 'original.png', 'share.jpg'].map((n) => `${id}/v1/${n}`).sort());
    expect(r.body.item).toMatchObject({ kind: 'image', current_version: 1, alt: { en: 'A red door' }, width_px: 2400 });
    expect(t.one('SELECT count(*) n FROM media_version').n).toBe(1);
    expect(t.one("SELECT count(*) n FROM audit_log WHERE action_code = 'media.upload'").n).toBe(1);
  });

  it('narrow originals get one variant at their own width (never upscaled)', async () => {
    const t = setup();
    const item = await upload(t, imageForm(500, 400));
    expect(item.variants.map((v: { code: string }) => v.code)).toEqual(['original', '500', 'share']);
  });

  it('rejects a missing variant file, an extra file, wrong declared sizes and wrong bytes; nothing is stored', async () => {
    const t = setup();
    expect((await t.call('POST', '/api/media', imageForm(2400, 1200, { drop: '1280' }))).body.error).toBe('variant_files_mismatch');
    expect((await t.call('POST', '/api/media', imageForm(2400, 1200, { extra: true }))).body.error).toBe('variant_files_mismatch');
    const plan = variantPlan(2400, 1200);
    const wrongName = imageForm(2400, 1200, { meta: { variants: plan.map((p) => ({ code: p.code === '640' ? '641' : p.code, width_px: p.width_px, height_px: p.height_px })) } });
    expect((await t.call('POST', '/api/media', wrongName)).body.error).toBe('variant_plan_mismatch');
    const wrongSize = imageForm(2400, 1200, { meta: { variants: plan.map((p) => ({ code: p.code, width_px: p.code === '640' ? 600 : p.width_px, height_px: p.height_px })) } });
    const bad = await t.call('POST', '/api/media', wrongSize);
    expect(bad.status).toBe(422);
    expect(bad.body.error).toBe('variant_size_mismatch');
    const jpegAsWebp = await t.call('POST', '/api/media', imageForm(2400, 1200, { webp: () => file('jpeg', 'x.webp', 'image/webp') }));
    expect(jpegAsWebp.body.error).toBe('variant_type');
    const huge = imageForm();
    huge.set('640', new File([new Uint8Array(10 * 1024 * 1024 + 1)], '640.webp', { type: 'image/webp' }));
    expect((await t.call('POST', '/api/media', huge)).body.error).toBe('variant_size');
    expect(keys(t)).toEqual([]);
    expect(t.one('SELECT count(*) n FROM media').n).toBe(0);
  });

  it('refuses a non-image original and a missing or empty alt', async () => {
    const t = setup();
    const f = imageForm();
    f.set('original', file('pdf', 'x.png', 'image/png'));
    expect((await t.call('POST', '/api/media', f)).body.error).toBe('original_type');
    expect((await t.call('POST', '/api/media', imageForm(2400, 1200, { meta: { alt: { en: '  ' } } }))).body.error).toBe('alt_required');
    expect((await t.call('POST', '/api/media', imageForm(2400, 1200, { meta: { alt: { fr: 'porte' } } }))).body.error).toBe('unknown_locale');
    expect(keys(t)).toEqual([]);
  });

  it('cleans up R2 when the database write fails', async () => {
    const t = setup();
    t.sql.exec("CREATE TRIGGER boom BEFORE INSERT ON media BEGIN SELECT RAISE(ABORT, 'invalid'); END;");
    await expect(t.call('POST', '/api/media', imageForm())).rejects.toThrow();
    expect(keys(t)).toEqual([]);
  });

  it('an R2 failure part way deletes what was written and saves nothing', async () => {
    const t = setup();
    t.bucket.failPutAfter = 2;
    const r = await t.call('POST', '/api/media', imageForm());
    expect(r.status).toBe(502);
    expect(keys(t)).toEqual([]);
    expect(t.one('SELECT count(*) n FROM media').n).toBe(0);
  });
});

describe('media list, meta, usage, trash', () => {
  it('lists with q, kind and paging', async () => {
    const t = setup();
    for (let i = 0; i < 3; i++) await upload(t, imageForm(2400, 1200, { meta: { alt: { en: i === 1 ? 'Blue boat' : 'Red door' } } }));
    const doc = new FormData();
    doc.set('meta', JSON.stringify({ kind: 'document' }));
    doc.set('file', file('pdf', 'menu.pdf', 'application/pdf'));
    expect((await t.call('POST', '/api/media', doc)).status).toBe(201);
    expect((await t.call('GET', '/api/media?kind=document')).body.items).toHaveLength(1);
    expect((await t.call('GET', '/api/media?kind=image&q=boat')).body.items).toHaveLength(1);
    expect((await t.call('GET', '/api/media?q=menu')).body.items[0].kind).toBe('document');
    const p1 = await t.call('GET', '/api/media?limit=2');
    expect(p1.body.items).toHaveLength(2);
    const p2 = await t.call('GET', `/api/media?limit=2&cursor=${p1.body.next_cursor}`);
    expect(p2.body.items).toHaveLength(2);
    expect(p2.body.next_cursor).toBeNull();
    expect((await t.call('GET', '/api/media?kind=video')).status).toBe(422);
  });

  it('updates alt, caption, credit and focal point; alt stays required; stale version is 409', async () => {
    const t = setup();
    const item = await upload(t);
    const r = await t.call('PATCH', `/api/media/${item.media_uuid}`, { row_version: 1, alt: { en: 'New', es: 'Nuevo' }, caption: { en: 'Cap' }, credit: 'Ana', focal_x: 0.2, focal_y: 0.8 });
    expect(r.body.item).toMatchObject({ alt: { en: 'New', es: 'Nuevo' }, caption: { en: 'Cap' }, credit: 'Ana', focal_x: 0.2, focal_y: 0.8, row_version: 2 });
    // the pages showing the image carry media:<uuid>; an edit clears them
    expect(t.all<{ cache_tags_json: string }>('SELECT cache_tags_json FROM purge_job').map((j) => JSON.parse(j.cache_tags_json))).toEqual([[`media:${item.media_uuid}`]]);
    expect((await t.call('PATCH', `/api/media/${item.media_uuid}`, { row_version: 2, alt: { en: '' } })).body.error).toBe('alt_required');
    expect((await t.call('PATCH', `/api/media/${item.media_uuid}`, { row_version: 1, credit: 'x' })).status).toBe(409);
    expect((await t.call('PATCH', `/api/media/${item.media_uuid}`, { row_version: 2, focal_x: 3 })).status).toBe(422);
    expect((await t.call('PATCH', `/api/media/${item.media_uuid}`, { row_version: 2 })).body.error).toBe('nothing_to_update');
  });

  it('where-used lists pages; trash is refused (409 in_use) while used, allowed after, and restore works', async () => {
    const t = setup();
    const item = await upload(t);
    const page = t.addItem({ title: 'About', slug: 'about' });
    const key = t.one('SELECT media_key k FROM media').k;
    t.sql.prepare('INSERT INTO media_usage (media_key, content_item_key, version_number) VALUES (?, ?, 1)').run(key, page.key);
    const used = await t.call('GET', `/api/media/${item.media_uuid}/usage`);
    expect(used.body.pages).toMatchObject([{ uuid: page.uuid, title: 'About', path: '/about/', site: 'main', version_number: 1 }]);
    const refused = await t.call('POST', `/api/media/${item.media_uuid}/trash`, { row_version: 1 });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe('in_use');
    expect(refused.body.pages).toHaveLength(1);
    expect(t.one('SELECT deleted_at_utc d FROM media').d).toBeNull();
    t.sql.prepare('DELETE FROM media_usage').run();
    const ok = await t.call('POST', `/api/media/${item.media_uuid}/trash`, { row_version: 1 });
    expect(ok.body.item.deleted_at_utc).toBeTruthy();
    expect((await t.call('GET', '/api/media')).body.items).toHaveLength(0);
    expect((await t.call('GET', '/api/media?trashed=1')).body.items).toHaveLength(1);
    const back = await t.call('POST', `/api/media/${item.media_uuid}/restore`, { row_version: 2 });
    expect(back.body.item.deleted_at_utc).toBeNull();
  });
});

describe('replace and prune', () => {
  const replaceForm = (version: number) => {
    const f = imageForm(1280, 640, { meta: {} });
    f.set('meta', JSON.stringify({ row_version: version, width_px: 1280, height_px: 640, variants: variantPlan(1280, 640).map((p) => ({ code: p.code, width_px: p.width_px, height_px: p.height_px })) }));
    return f;
  };

  it('replace writes v2, keeps v1 and records both versions; stale replace stores nothing', async () => {
    const t = setup();
    const item = await upload(t);
    const id = item.media_uuid as string;
    const stale = await t.call('POST', `/api/media/${id}/replace`, replaceForm(9));
    expect(stale.status).toBe(409);
    expect(keys(t).every((k) => k.startsWith(`${id}/v1/`))).toBe(true);
    const r = await t.call('POST', `/api/media/${id}/replace`, replaceForm(1));
    expect(r.status).toBe(200);
    expect(r.body.item).toMatchObject({ current_version: 2, width_px: 1280, r2_key_prefix: `${id}/v2/` });
    expect(keys(t).filter((k) => k.startsWith(`${id}/v1/`))).toHaveLength(5);
    expect(keys(t).filter((k) => k.startsWith(`${id}/v2/`))).toHaveLength(4);
    const detail = await t.call('GET', `/api/media/${id}`);
    expect(detail.body.versions.map((v: { version_number: number }) => v.version_number)).toEqual([2, 1]);
  });

  it('a failed replace (stale in the database) deletes the new objects', async () => {
    const t = setup();
    const item = await upload(t);
    t.sql.prepare('UPDATE media SET row_version = row_version').run();
    const before = keys(t);
    const r = await t.call('POST', `/api/media/${item.media_uuid}/replace`, replaceForm(1));
    expect(r.status).toBe(409);
    expect(keys(t)).toEqual(before);
  });

  it('prune deletes only unreferenced old versions, never the current one, and is idempotent', async () => {
    const t = setup();
    const item = await upload(t);
    const id = item.media_uuid as string;
    await t.call('POST', `/api/media/${id}/replace`, replaceForm(1));
    await t.call('POST', `/api/media/${id}/replace`, replaceForm(2));
    const page = t.addItem({ slug: 'home-ish' });
    const key = t.one('SELECT media_key k FROM media').k;
    t.sql.prepare('INSERT INTO media_usage (media_key, content_item_key, version_number) VALUES (?, ?, 1)').run(key, page.key);
    const r1 = await pruneUnusedVersions(t.env);
    expect(r1).toEqual({ pruned: 1, kept: 1 });
    expect(keys(t).some((k) => k.startsWith(`${id}/v1/`))).toBe(true);
    expect(keys(t).some((k) => k.startsWith(`${id}/v2/`))).toBe(false);
    expect(keys(t).some((k) => k.startsWith(`${id}/v3/`))).toBe(true);
    expect(t.all('SELECT version_number v, removed_at_utc r FROM media_version ORDER BY v').map((x) => x.r !== null)).toEqual([false, true, false]);
    t.sql.prepare('DELETE FROM media_usage').run();
    expect(await pruneUnusedVersions(t.env)).toEqual({ pruned: 1, kept: 0 });
    expect(keys(t).every((k) => k.startsWith(`${id}/v3/`))).toBe(true);
    expect(await pruneUnusedVersions(t.env)).toEqual({ pruned: 0, kept: 0 });
  });
});

describe('documents', () => {
  const docForm = (f: File) => {
    const form = new FormData();
    form.set('meta', JSON.stringify({ kind: 'document', credit: 'Town' }));
    form.set('file', f);
    return form;
  };
  it('stores a PDF as <uuid>/v1/file.pdf and replaces it', async () => {
    const t = setup();
    const r = await t.call('POST', '/api/media', docForm(file('pdf', 'menu.pdf', 'application/pdf')));
    expect(r.status).toBe(201);
    expect(r.body.item).toMatchObject({ kind: 'document', width_px: null, credit: 'Town' });
    const id = r.body.item.media_uuid as string;
    expect(keys(t)).toEqual([`${id}/v1/file.pdf`]);
    const f = new FormData();
    f.set('meta', JSON.stringify({ row_version: 1, kind: 'document' }));
    f.set('file', file('pdf', 'menu2.pdf', 'application/pdf'));
    const rep = await t.call('POST', `/api/media/${id}/replace`, f);
    expect(rep.body.item.current_version).toBe(2);
  });
  it('rejects wrong type, wrong extension, fake PDF bytes and oversize', async () => {
    const t = setup();
    expect((await t.call('POST', '/api/media', docForm(file('pdf', 'a.exe', 'application/x-msdownload')))).body.error).toBe('document_type');
    expect((await t.call('POST', '/api/media', docForm(file('pdf', 'a.txt', 'application/pdf')))).body.error).toBe('document_extension');
    expect((await t.call('POST', '/api/media', docForm(file('png', 'a.pdf', 'application/pdf')))).body.error).toBe('document_content');
    const big = new File([new Uint8Array(25 * 1024 * 1024 + 1)], 'big.pdf', { type: 'application/pdf' });
    expect((await t.call('POST', '/api/media', docForm(big))).body.error).toBe('document_size');
    expect(keys(t)).toEqual([]);
  });
});
