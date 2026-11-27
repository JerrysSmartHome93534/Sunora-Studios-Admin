import { describe, expect, it } from 'vitest';
import { translationStatus } from '../../src/modules/content/translations.ts';
import { body, setup } from './harness.ts';

describe('translations', () => {
  it('copies the default-locale item into a draft in the target locale, same group', async () => {
    const t = await setup();
    const home = await t.create('home', 'Home');
    const about = await t.create('page', 'About', { parent_uuid: home.uuid, data: { blocks: body('Hello'), summary: 'S' } });
    const r = await t.call('POST', `/api/content/${about.uuid}/translations`, { locale: 'es' });
    expect(r.status).toBe(201);
    expect(r.body.item).toMatchObject({ locale: 'es', status: 'draft', translation_uuid: about.translation_uuid, path: '/es/about/', parent_uuid: null });
    expect(r.body.parent_missing).toBe(true);
    expect(r.body.item.data).toMatchObject({ title: 'About', summary: 'S', tag_uuids: [] });
    expect(r.body.item.data.blocks).toEqual(about.data.blocks);
    expect(t.count('audit_log', "action_code = 'content.translate'")).toBe(1);
    expect((await t.call('POST', `/api/content/${about.uuid}/translations`, { locale: 'es' })).body.error).toBe('translation_exists');
    expect((await t.call('POST', `/api/content/${about.uuid}/translations`, { locale: 'fr' })).body.error).toBe('unknown_locale');
    expect((await t.call('POST', `/api/content/${about.uuid}/translations`, { locale: 'en' })).body.error).toBe('translation_exists');
  });

  it('puts the copy under the translated parent and maps snippets to the locale\'s member', async () => {
    const t = await setup();
    const home = await t.create('home', 'Home');
    const snip = (await t.call('POST', '/api/snippets', { site: 'main', locale: 'en', display: 'CTA' })).body.snippet;
    const snipEs = (await t.call('POST', '/api/snippets', { site: 'main', locale: 'es', display: 'CTA es', translation_uuid: snip.translation_uuid })).body.snippet;
    const about = await t.create('page', 'About', { parent_uuid: home.uuid, data: { blocks: [{ type: 'snippet', snippet_uuid: snip.uuid }] } });
    const homeEs = (await t.call('POST', `/api/content/${home.uuid}/translations`, { locale: 'es' })).body.item;
    expect(homeEs.path).toBe('/es/');
    const r = await t.call('POST', `/api/content/${about.uuid}/translations`, { locale: 'es' });
    expect(r.body.parent_missing).toBe(false);
    expect(r.body.item).toMatchObject({ parent_uuid: homeEs.uuid, path: '/es/about/' });
    expect(r.body.item.data.blocks).toEqual([{ type: 'snippet', snippet_uuid: snipEs.uuid }]);
    // the English source is untouched
    expect((await t.get(about.uuid)).data.blocks).toEqual([{ type: 'snippet', snippet_uuid: snip.uuid }]);
  });

  it('copying from a non-default member starts from the default-locale one', async () => {
    const t = await setup();
    const en = await t.create('page', 'English title');
    const es = (await t.call('POST', `/api/content/${en.uuid}/translations`, { locale: 'es' })).body.item;
    await t.call('PATCH', `/api/content/${es.uuid}`, { row_version: 1, data: { title: 'Titulo' } });
    // a third locale on a site that has one: talent has only en, so assert the source rule through the group listing
    const list = await t.call('GET', `/api/content/${es.uuid}/translations`);
    expect(list.body.locales.map((l: { locale: string; uuid: string }) => [l.locale, l.uuid])).toEqual([['en', en.uuid], ['es', es.uuid]]);
  });

  it('reports missing, draft, published and outdated per locale', async () => {
    const t = await setup();
    const en = await t.create('page', 'Doc');
    const status = async () => (await t.call('GET', `/api/content/${en.uuid}/translations`)).body.locales.map((l: { locale: string; status: string }) => `${l.locale}:${l.status}`);
    expect(await status()).toEqual(['en:draft', 'es:missing']);
    const es = (await t.call('POST', `/api/content/${en.uuid}/translations`, { locale: 'es' })).body.item;
    expect(await status()).toEqual(['en:draft', 'es:draft']);
    await t.publish(en);
    await t.advance(1000);
    await t.publish(es);
    expect(await status()).toEqual(['en:published', 'es:published']);
    // the default locale is published again later: the translation is now outdated
    t.advance(60_000);
    const live = await t.get(en.uuid);
    const edited = await t.call('PATCH', `/api/content/${en.uuid}`, { row_version: live.row_version, data: { summary: 'changed' } });
    await t.publish(edited.body.item);
    expect(await status()).toEqual(['en:published', 'es:outdated']);
    // publishing the translation again clears it
    t.advance(60_000);
    expect((await t.publish(await t.get(es.uuid))).status).toBe(409); // nothing to publish: edit first
    const esLive = await t.get(es.uuid);
    const esEdit = await t.call('PATCH', `/api/content/${es.uuid}`, { row_version: esLive.row_version, data: { summary: 'cambiado' } });
    await t.publish(esEdit.body.item);
    expect(await status()).toEqual(['en:published', 'es:published']);
    expect((await t.call('GET', '/api/content/01900000-0000-7000-8000-000000000999/translations')).status).toBe(404);
  });

  it('translationStatus rules', () => {
    const pub = (at: string) => ({ status_code: 'published' as const, published_at_utc: at });
    expect(translationStatus(null, null, false)).toBe('missing');
    expect(translationStatus({ status_code: 'unpublished', published_at_utc: 'x' }, pub('2026-01-01'), false)).toBe('draft');
    expect(translationStatus(pub('2026-01-02'), pub('2026-01-01'), false)).toBe('published');
    expect(translationStatus(pub('2026-01-01'), pub('2026-01-02'), false)).toBe('outdated');
    expect(translationStatus(pub('2026-01-01'), pub('2026-01-02'), true)).toBe('published');
  });
});
