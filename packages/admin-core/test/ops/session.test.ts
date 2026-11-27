import { describe, expect, it } from 'vitest';
import { ACTOR, jsonOf, rig, useFakes } from './setup.ts';
import { mediaHost, readModuleFlags } from '../../src/modules/ops/session.ts';

const { fetchMock } = useFakes();

describe('GET /api/session', () => {
  it('401 without an actor, 405 on POST, passes sub-paths on', async () => {
    const r = await rig();
    expect((await r.call('/api/session', {}, null)).status).toBe(401);
    expect((await r.call('/api/session', { method: 'POST' })).status).toBe(405);
    expect((await r.call('/api/session/x')).status).toBe(404);
  });

  it('returns actor, version, project, sites with locales, module flags, and makes no network call', async () => {
    const r = await rig({ PROJECT_NAME: 'Demo Co', MODULES: '{"board":false,"content":true,"junk":"x"}', AUTH_MODE: 'access' });
    const body = await jsonOf(await r.call('/api/session'));
    expect(body).toMatchObject({ ok: true, actor: ACTOR, version: '1.2.3', project_name: 'Demo Co', auth_mode: 'access', demo: false });
    expect(body.modules).toEqual({ board: false, content: true });
    const main = body.sites.find((s: { site_code: string }) => s.site_code === 'main');
    expect(main.locales).toEqual(['en', 'es']);
    expect(body.sites.some((s: { site_code: string }) => s.site_code === 'admin')).toBe(false);
    // Collections from the table name the Entries screens.
    expect(body.collections.map((c: { code: string }) => c.code)).toEqual(['blog', 'portfolio', 'publications', 'presentations', 'talent_blog', 'projects']);
    expect(body.collections[5]).toMatchObject({ code: 'projects', label: 'Projects', site: 'talent', list_style: 'curated', path_prefix: '/projects/' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('defaults: project name Admin, no module flags, passkey mode reported', async () => {
    const r = await rig({ AUTH_MODE: 'passkey', DEMO: '1' });
    const body = await jsonOf(await r.call('/api/session'));
    expect(body).toMatchObject({ project_name: 'Admin', modules: {}, auth_mode: 'passkey', demo: true });
  });
});

describe('media host in the session', () => {
  it('reports MEDIA_HOST lower-cased; null when unset, invalid, or in demo', async () => {
    const r1 = await rig({ MEDIA_HOST: 'Media.Example.com' });
    expect((await jsonOf(await r1.call('/api/session'))).media_host).toBe('media.example.com');
    const r2 = await rig({});
    expect((await jsonOf(await r2.call('/api/session'))).media_host).toBeNull();
    expect(mediaHost({ MEDIA_HOST: 'bad host/x' })).toBeNull();
    expect(mediaHost({ MEDIA_HOST: 'media.localhost', DEMO: '1' })).toBeNull();
    expect(mediaHost({ MEDIA_HOST: ' media.localhost ' })).toBe('media.localhost');
  });
});

describe('readModuleFlags', () => {
  it('tolerates missing and malformed input', () => {
    expect(readModuleFlags(undefined)).toEqual({});
    expect(readModuleFlags('not json')).toEqual({});
    expect(readModuleFlags('[1]')).toEqual({});
    expect(readModuleFlags('null')).toEqual({});
  });
});
