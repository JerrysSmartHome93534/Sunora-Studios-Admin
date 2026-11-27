import { describe, expect, it } from 'vitest';
import { variantPlan } from '@tpl/core/media-variants';
import { runChain } from '../../src/modules.ts';
import { audienceModules } from '../../src/modules/audience/index.ts';
import { ACTOR, file, setup } from './harness.ts';

function form(w = 2400, h = 1200) {
  const plan = variantPlan(w, h);
  const f = new FormData();
  f.set('meta', JSON.stringify({ width_px: w, height_px: h, alt: { en: 'A red door' }, variants: plan.map((p) => ({ code: p.code, width_px: p.width_px, height_px: p.height_px })) }));
  f.set('original', file('png', 'door.png', 'image/png'));
  for (const p of plan) f.set(p.code, p.content_type === 'image/jpeg' ? file('jpeg', `${p.code}.jpg`, 'image/jpeg') : file('webp', `${p.code}.webp`, 'image/webp'));
  return f;
}
const raw = (t: ReturnType<typeof setup>, path: string, actor: string | null = ACTOR, method = 'GET') =>
  runChain(audienceModules, new Request(`http://admin.test${path}`, { method }), t.env, {} as ExecutionContext, actor) as Promise<Response>;

describe('GET /api/media/:uuid/file/:variant', () => {
  it('streams a variant with its type, private cache and nosniff; needs a signed-in actor', async () => {
    const t = setup();
    const m = (await t.call('POST', '/api/media', form())).body.item;
    const r = await raw(t, `/api/media/${m.media_uuid}/file/640`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('image/webp');
    expect(r.headers.get('cache-control')).toContain('private');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await r.arrayBuffer()).byteLength).toBeGreaterThan(0);
    expect((await raw(t, `/api/media/${m.media_uuid}/file/share`)).headers.get('content-type')).toBe('image/jpeg');
    expect((await raw(t, `/api/media/${m.media_uuid}/file/original`)).headers.get('content-type')).toBe('image/png');
    expect((await raw(t, `/api/media/${m.media_uuid}/file/640`, null)).status).toBe(401);
  });

  it('404 for unknown variants, versions, codes and media; 405 for non-GET', async () => {
    const t = setup();
    const m = (await t.call('POST', '/api/media', form())).body.item;
    for (const p of [`/api/media/${m.media_uuid}/file/999`, `/api/media/${m.media_uuid}/file/..%2Fx`, `/api/media/${m.media_uuid}/file/640?v=2`, `/api/media/${m.media_uuid}/file/640?v=0`, '/api/media/018f0000-0000-7000-8000-000000000000/file/640']) {
      expect((await raw(t, p)).status, p).toBe(404);
    }
    expect((await raw(t, `/api/media/${m.media_uuid}/file/640`, ACTOR, 'POST')).status).toBe(405);
  });

  it('an older version keeps being served after a replace (?v=1), and the default follows the current one', async () => {
    const t = setup();
    const m = (await t.call('POST', '/api/media', form())).body.item;
    const rep = form();
    rep.set('meta', JSON.stringify({ row_version: m.row_version, width_px: 2400, height_px: 1200, variants: variantPlan(2400, 1200).map((p) => ({ code: p.code, width_px: p.width_px, height_px: p.height_px })) }));
    expect((await t.call('POST', `/api/media/${m.media_uuid}/replace`, rep)).status).toBe(200);
    expect((await raw(t, `/api/media/${m.media_uuid}/file/1280?v=1`)).status).toBe(200);
    expect((await raw(t, `/api/media/${m.media_uuid}/file/1280?v=2`)).status).toBe(200);
    expect((await raw(t, `/api/media/${m.media_uuid}/file/1280`)).status).toBe(200);
  });

  it('documents download as attachments with a sanitised name', async () => {
    const t = setup();
    const f = new FormData();
    f.set('meta', JSON.stringify({ kind: 'document' }));
    f.set('file', file('pdf', 'Price list "2026".pdf', 'application/pdf'));
    const m = (await t.call('POST', '/api/media', f)).body.item;
    const r = await raw(t, `/api/media/${m.media_uuid}/file/file`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/pdf');
    expect(r.headers.get('content-disposition')).toBe('attachment; filename="Price_list_2026_.pdf"');
  });
});
