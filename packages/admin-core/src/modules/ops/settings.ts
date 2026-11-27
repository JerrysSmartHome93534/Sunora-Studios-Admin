import type { AdminModule } from '../../modules.ts';
import { json, route } from '../../data.ts';
import type { OpsEnv } from './env.ts';
import { guard, safe } from './util.ts';

/** Only these meta keys are shown; meta also holds caches and cursors that mean nothing to a person. */
const META_SHOWN = ['writes_today', 'writes_date', 'refreshed_at'];

/** GET /api/settings: read-only summary. Setting VALUES are never returned here (site code injection is edited in content). */
export const settings: AdminModule = async (req, env, _ctx, actor) => {
  const seg = route(new URL(req.url).pathname, 'settings');
  if (!seg) return null;
  const g = guard(req, actor, ['GET']);
  if (g) return g;
  if (seg.length) return null;
  const db = (env as OpsEnv).DB;
  const count = (table: string, where = '') => safe(async () => (await db.prepare(`SELECT count(*) AS n FROM ${table}${where}`).first<{ n: number }>())?.n ?? 0, 0);
  const counts = {
    sites: await count('site_catalog'),
    locales: await count('site_locale'),
    content_items: await count('content_item', ' WHERE deleted_at_utc IS NULL'),
    contacts: await count('contact', ' WHERE deleted_at_utc IS NULL'),
    messages: await count('messages'),
    signups: await count('signups'),
    media: await count('media', ' WHERE deleted_at_utc IS NULL'),
  };
  const project = await safe(async () => (await db.prepare('SELECT setting_code, modified_by, modified_at_utc, row_version FROM settings ORDER BY setting_code').all()).results, []);
  const site = await safe(
    async () =>
      (await db.prepare('SELECT c.site_code, s.setting_code, s.modified_by, s.modified_at_utc, s.row_version FROM site_setting s JOIN site_catalog c USING (site_key) ORDER BY c.sort_order, c.site_code, s.setting_code').all()).results,
    [],
  );
  const meta = await safe(async () => (await db.prepare(`SELECT meta_code, value_text FROM meta WHERE meta_code IN (${META_SHOWN.map(() => '?').join(',')})`).bind(...META_SHOWN).all<{ meta_code: string; value_text: string | null }>()).results, []);
  return json({
    ok: true,
    version: env.VERSION,
    template_version: (env as OpsEnv).TEMPLATE_VERSION ?? null,
    actor,
    auth_mode: env.AUTH_MODE ?? 'access',
    counts,
    config: { project_settings: project, site_settings: site, meta: Object.fromEntries(meta.map((m) => [m.meta_code, m.value_text])) },
  });
};
