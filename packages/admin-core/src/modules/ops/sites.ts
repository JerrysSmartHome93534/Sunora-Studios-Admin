import type { AdminModule } from '../../modules.ts';
import { json, route } from '../../data.ts';
import type { OpsEnv } from './env.ts';
import { dateDaysAgo, deps, fetchTimeout, guard, isoDaysAgo, safe } from './util.ts';

export interface SiteRow {
  site_code: string;
  host: string | null;
  url: string | null;
  locales: string[];
  default_locale: string | null;
  is_launched: boolean;
  synthetic: boolean;
  health: { ok: boolean; status: number | null; ms: number | null; error?: string; version?: string };
  visits_7d: number | null;
  new_messages: number | null;
  messages_7d: number | null;
  signups_7d: number | null;
}

async function probe(host: string): Promise<SiteRow['health']> {
  const t0 = deps.now().getTime();
  try {
    const res = await fetchTimeout(`https://${host}/health`, { method: 'GET', redirect: 'manual' });
    const ms = deps.now().getTime() - t0;
    let version: string | undefined;
    try {
      const body = (await res.json()) as { version?: unknown };
      if (typeof body.version === 'string') version = body.version;
    } catch {
      /* body is optional */
    }
    return { ok: res.status >= 200 && res.status < 300, status: res.status, ms, ...(version ? { version } : {}) };
  } catch (e) {
    return { ok: false, status: null, ms: null, error: e instanceof Error && e.message === 'timeout' ? 'timeout' : 'unreachable' };
  }
}

interface CatalogRow {
  site_key: number;
  site_code: string;
  host_primary: string;
  is_launched: number;
}

/** Read model shared by GET /api/sites and the overview. `probes: false` skips the network (counts only). */
export async function sitesReport(env: OpsEnv, probes = true): Promise<SiteRow[]> {
  const now = deps.now();
  const since = dateDaysAgo(now, 6);
  const since7 = isoDaysAgo(now, 7);
  const cat = (await env.DB.prepare('SELECT site_key, site_code, host_primary, is_launched FROM site_catalog ORDER BY sort_order, site_code').all<CatalogRow>()).results;
  const locs = await safe(async () => (await env.DB.prepare('SELECT site_key, locale_code, is_default FROM site_locale ORDER BY sort_order, locale_code').all<{ site_key: number; locale_code: string; is_default: number }>()).results, []);
  const visits = await safe(async () => (await env.DB.prepare('SELECT site_code, SUM(visits) AS n FROM analytics_daily WHERE date >= ? GROUP BY site_code').bind(since).all<{ site_code: string; n: number }>()).results, []);
  const newMsgs = await safe(async () => (await env.DB.prepare("SELECT site_key, count(*) AS n FROM messages WHERE status_code = 'new' AND is_test = 0 AND erased_at_utc IS NULL GROUP BY site_key").all<{ site_key: number; n: number }>()).results, []);
  const msgs7 = await safe(async () => (await env.DB.prepare('SELECT site_key, count(*) AS n FROM messages WHERE created_at_utc >= ? AND is_test = 0 GROUP BY site_key').bind(since7).all<{ site_key: number; n: number }>()).results, []);
  const sign7 = await safe(async () => (await env.DB.prepare('SELECT site_key, count(*) AS n FROM signups WHERE created_at_utc >= ? AND is_test = 0 GROUP BY site_key').bind(since7).all<{ site_key: number; n: number }>()).results, []);
  const byKey = (rows: { site_key: number; n: number }[], k: number) => rows.find((r) => r.site_key === k)?.n ?? 0;

  const healths = await Promise.all(cat.map((s) => (probes ? probe(s.host_primary) : Promise.resolve({ ok: true, status: null, ms: null } as SiteRow['health']))));
  const rows: SiteRow[] = cat.map((s, i) => {
    const l = locs.filter((x) => x.site_key === s.site_key);
    return {
      site_code: s.site_code,
      host: s.host_primary,
      url: `https://${s.host_primary}/`,
      locales: l.map((x) => x.locale_code),
      default_locale: l.find((x) => x.is_default === 1)?.locale_code ?? null,
      is_launched: s.is_launched === 1,
      synthetic: false,
      health: healths[i]!,
      visits_7d: visits.find((v) => v.site_code === s.site_code)?.n ?? 0,
      new_messages: byKey(newMsgs, s.site_key),
      messages_7d: byKey(msgs7, s.site_key),
      signups_7d: byKey(sign7, s.site_key),
    };
  });
  const adminHost = env.ADMIN_HOSTS?.split(',')[0]?.trim() || null;
  rows.push({
    site_code: 'admin',
    host: adminHost,
    url: adminHost ? `https://${adminHost}/` : null,
    locales: [],
    default_locale: null,
    is_launched: true,
    synthetic: true,
    // This Worker is answering, so the admin is up by definition.
    health: { ok: true, status: 200, ms: 0, ...(env.VERSION ? { version: env.VERSION } : {}) },
    visits_7d: null,
    new_messages: null,
    messages_7d: null,
    signups_7d: null,
  });
  return rows;
}

/** GET /api/sites */
export const sites: AdminModule = async (req, env, _ctx, actor) => {
  const seg = route(new URL(req.url).pathname, 'sites');
  if (!seg) return null;
  const g = guard(req, actor, ['GET']);
  if (g) return g;
  if (seg.length) return null;
  return json({ ok: true, sites: await sitesReport(env as OpsEnv) });
};
