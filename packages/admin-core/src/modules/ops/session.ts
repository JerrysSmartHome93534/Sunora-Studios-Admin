import type { AdminModule } from '../../modules.ts';
import { json, route } from '../../data.ts';
import type { OpsEnv } from './env.ts';
import { collectionInfo, listCollections } from '../content/model.ts';
import { sitesReport } from './sites.ts';
import { guard, safe } from './util.ts';

/** MODULES is JSON of the config `modules` block. Missing or unreadable = {} (every module on); only an explicit false turns one off. */
export function readModuleFlags(raw: string | undefined): Record<string, boolean> {
  if (!raw) return {};
  try {
    const v: unknown = JSON.parse(raw);
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter(([, on]) => typeof on === 'boolean')) as Record<string, boolean>;
  } catch {
    return {};
  }
}

/** The R2 custom domain for media URLs; null in demo (no real domain exists, the console uses /api/media/:id/file) or when unset or not a hostname. */
export function mediaHost(e: { MEDIA_HOST?: string; DEMO?: string }): string | null {
  const h = e.MEDIA_HOST?.trim().toLowerCase();
  return e.DEMO !== '1' && h && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h) ? h : null;
}

/** GET /api/session: who is signed in and what the console should show. No network, no secrets. */
export const session: AdminModule = async (req, env, _ctx, actor) => {
  const seg = route(new URL(req.url).pathname, 'session');
  if (!seg || seg.length) return null;
  const g = guard(req, actor, ['GET']);
  if (g) return g;
  const e = env as OpsEnv;
  const flags = readModuleFlags(e.MODULES);
  const rows = await safe(() => sitesReport(e, false), []);
  const sites = rows.filter((s) => !s.synthetic).map((s) => ({ site_code: s.site_code, host: s.host, locales: s.locales, default_locale: s.default_locale }));
  // Collections (config-only) name the Entries screens in the admin menu.
  const collections = await safe(async () => (await listCollections(e.DB)).map(collectionInfo), []);
  return json({
    ok: true,
    actor,
    version: e.VERSION,
    template_version: e.TEMPLATE_VERSION ?? null,
    /** The cron schedule, or null when the project has none (scheduled publish and nightly jobs do not run). */
    cron: e.CRON_SCHEDULE === undefined ? '*/5 * * * *' : e.CRON_SCHEDULE || null,
    project_name: e.PROJECT_NAME?.trim() || 'Admin',
    auth_mode: e.AUTH_MODE === 'passkey' ? 'passkey' : 'access',
    demo: e.DEMO === '1',
    media_host: mediaHost(e),
    sites,
    collections,
    modules: flags,
  });
};
