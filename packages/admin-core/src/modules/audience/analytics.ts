/**
 * Traffic: Cloudflare Web Analytics (RUM) pulled into analytics_daily by a daily cron (or the Refresh button).
 *   GET /api/analytics?range=7|30|90&site     POST /api/analytics/refresh
 *   (page speed and breakdowns: visits.ts -> GET /api/analytics/visitors, POST /api/analytics/visitors/refresh)
 * Budget (site.config budget.*): at most ANALYTICS_ROWS_PER_RUN rows per pull and ANALYTICS_ROWS_PER_DAY per UTC day,
 * counted in `meta` (analytics_rows_date / analytics_rows_today). Over the cap, low-volume paths fold into "(other)".
 * `configured:false` when CF_ANALYTICS_TOKEN, CF_ACCOUNT_ID or every site's rum_site_tag is missing.
 */
import { utcDay } from '@tpl/core/time';
import { auditStmt, json, route, runBatch } from '../../data.ts';
import type { AdminModule } from '../../modules.ts';
import { addDays, gql, hasCf, type FetchLike } from './cf.ts';
import { intVar, type AudienceEnv } from './env.ts';
import { bad, methodNotAllowed, metaGet, metaUpsert, needActor } from './util.ts';
import { refreshVisits, visitorsReport } from './visits.ts';

export const OTHER = '(other)';
export const DIRECT = '(direct)';
const PULL_DAYS = 30;

export interface Row {
  date: string;
  site_code: string;
  path: string;
  referer_host: string;
  views: number;
  visits: number;
}

interface Group {
  count: number;
  sum: { visits: number };
  dimensions: { date: string; requestPath: string | null; refererHost: string | null };
}

const QUERY = (withHost: boolean) =>
  `query($a:string!,$s:string!,$d0:Date!,$d1:Date!${withHost ? ',$h:string!' : ''}){viewer{accounts(filter:{accountTag:$a}){rumPageloadEventsAdaptiveGroups(limit:10000,filter:{siteTag:$s,date_geq:$d0,date_leq:$d1${withHost ? ',requestHost:$h' : ''}}){count sum{visits} dimensions{date requestPath refererHost}}}}}`;

/** GraphQL groups -> one row per (date, path, referer host). */
export function toRows(groups: Group[], site: string): Row[] {
  const out = new Map<string, Row>();
  for (const g of groups) {
    const path = g.dimensions.requestPath || '/';
    const referer_host = (g.dimensions.refererHost ?? '').toLowerCase();
    const key = `${g.dimensions.date}\u0000${path}\u0000${referer_host}`;
    const hit = out.get(key);
    if (hit) {
      hit.views += g.count;
      hit.visits += g.sum.visits;
    } else out.set(key, { date: g.dimensions.date, site_code: site, path, referer_host, views: g.count, visits: g.sum.visits });
  }
  return [...out.values()];
}

function merge(rows: Row[], pick: (r: Row) => Row): Row[] {
  const out = new Map<string, Row>();
  for (const r of rows) {
    const m = pick(r);
    const key = `${m.date}\u0000${m.site_code}\u0000${m.path}\u0000${m.referer_host}`;
    const hit = out.get(key);
    if (hit) {
      hit.views += m.views;
      hit.visits += m.visits;
    } else out.set(key, { ...m });
  }
  return [...out.values()];
}

/** Keep rows within `max`: fold low-volume paths into "(other)", then low-volume referrers, then drop the smallest. */
export function capRows(rows: Row[], max: number): Row[] {
  if (rows.length <= max) return rows;
  const total = (key: (r: Row) => string) => {
    const t = new Map<string, number>();
    for (const r of rows) t.set(key(r), (t.get(key(r)) ?? 0) + r.views);
    return t;
  };
  const keepTop = (t: Map<string, number>, n: number) => new Set([...t].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k));
  let cur = rows;
  for (const n of [200, 60, 20]) {
    const keep = keepTop(total((r) => `${r.site_code}\u0000${r.path}`), n);
    cur = merge(cur, (r) => (keep.has(`${r.site_code}\u0000${r.path}`) ? r : { ...r, path: OTHER }));
    if (cur.length <= max) return cur;
  }
  const refs = keepTop(total((r) => `${r.site_code}\u0000${r.referer_host}`), 30);
  cur = merge(cur, (r) => (refs.has(`${r.site_code}\u0000${r.referer_host}`) ? r : { ...r, referer_host: OTHER }));
  if (cur.length <= max) return cur;
  return cur.sort((a, b) => b.views - a.views).slice(0, max);
}

export interface RefreshResult {
  ok: boolean;
  configured: boolean;
  skipped?: 'not_configured' | 'daily_cap';
  rows: number;
  capped: boolean;
  from?: string;
  to?: string;
  error?: string;
}

interface SiteTag {
  site_code: string;
  host: string;
  site_tag: string;
}
export const analyticsSites = async (db: D1Database): Promise<SiteTag[]> => (await db.prepare('SELECT site_code, host, site_tag FROM analytics_sites ORDER BY site_code').all<SiteTag>()).results;

export async function analyticsConfigured(env: AudienceEnv, site?: string | null): Promise<boolean> {
  if (!hasCf(env)) return false;
  const sites = await analyticsSites(env.DB);
  return site ? sites.some((s) => s.site_code === site) : sites.length > 0;
}

const COLS = '(date, site_code, path, referer_host, views, visits)';
const ROWS_PER_STMT = 16; // 6 binds each: stays under D1's 100 bound parameters

/** Pull the last 30 days of every configured site into analytics_daily (re-pulled days are replaced, so folding never double counts). */
export async function refreshAnalytics(env: AudienceEnv, opts: { fetchImpl?: FetchLike; now?: Date; actor?: string } = {}): Promise<RefreshResult> {
  const f = opts.fetchImpl ?? fetch;
  const now = opts.now ?? new Date();
  const actor = opts.actor ?? 'system:analytics';
  if (!hasCf(env)) return { ok: false, configured: false, skipped: 'not_configured', rows: 0, capped: false };
  const sites = await analyticsSites(env.DB);
  if (!sites.length) return { ok: false, configured: false, skipped: 'not_configured', rows: 0, capped: false };

  const today = utcDay(now);
  const usedToday = (await metaGet(env.DB, 'analytics_rows_date')) === today ? Number((await metaGet(env.DB, 'analytics_rows_today')) ?? 0) || 0 : 0;
  const perRun = intVar(env.ANALYTICS_ROWS_PER_RUN, 3000);
  const room = Math.min(perRun, intVar(env.ANALYTICS_ROWS_PER_DAY, 6000) - usedToday);
  if (room <= 0) return { ok: true, configured: true, skipped: 'daily_cap', rows: 0, capped: true };

  const from = addDays(today, -(PULL_DAYS - 1));
  let rows: Row[] = [];
  try {
    for (const s of sites) {
      const shared = sites.filter((x) => x.site_tag === s.site_tag).length > 1;
      const data = await gql<{ viewer: { accounts: { rumPageloadEventsAdaptiveGroups?: Group[] }[] } }>(
        env,
        QUERY(shared),
        { a: env.CF_ACCOUNT_ID, s: s.site_tag, d0: from, d1: today, ...(shared ? { h: s.host } : {}) },
        f,
      );
      rows.push(...toRows(data.viewer.accounts[0]?.rumPageloadEventsAdaptiveGroups ?? [], s.site_code));
    }
  } catch (e) {
    return { ok: false, configured: true, rows: 0, capped: false, error: e instanceof Error ? e.message : String(e) };
  }
  const before = rows.length;
  rows = capRows(rows, room);
  const db = env.DB;
  const stmts: D1PreparedStatement[] = sites.map((s) => db.prepare('DELETE FROM analytics_daily WHERE site_code = ? AND date >= ? AND date <= ?').bind(s.site_code, from, today));
  for (let i = 0; i < rows.length; i += ROWS_PER_STMT) {
    const chunk = rows.slice(i, i + ROWS_PER_STMT);
    stmts.push(db.prepare(`INSERT INTO analytics_daily ${COLS} VALUES ${chunk.map(() => '(?,?,?,?,?,?)').join(',')}`).bind(...chunk.flatMap((r) => [r.date, r.site_code, r.path, r.referer_host, r.views, r.visits])));
  }
  stmts.push(
    metaUpsert(db, 'analytics_rows_date', today),
    metaUpsert(db, 'analytics_rows_today', String(usedToday + rows.length)),
    metaUpsert(db, 'analytics_last_refresh_utc', now.toISOString()),
    auditStmt(db, actor, 'analytics.refresh', null, null, { rows: rows.length, capped: before > rows.length }),
  );
  // One batch: the old rows of the window go and the new ones arrive together (atomic).
  const r = await runBatch(db, stmts);
  if (r instanceof Response) return { ok: false, configured: true, rows: 0, capped: false, error: 'write_failed' };
  return { ok: true, configured: true, rows: rows.length, capped: before > rows.length, from, to: today };
}

// ---- report -------------------------------------------------------------------------------------------------------

const norm = (h: string) => h.trim().toLowerCase().replace(/^www\./, '');

export async function ownHosts(env: AudienceEnv): Promise<Set<string>> {
  const r = await env.DB.prepare('SELECT host_primary, hosts_preview FROM site_catalog').all<{ host_primary: string; hosts_preview: string }>();
  const out = new Set<string>();
  for (const s of r.results) {
    out.add(norm(s.host_primary));
    try {
      for (const h of JSON.parse(s.hosts_preview) as string[]) out.add(norm(h));
    } catch {
      /* a bad preview list only means fewer own hosts */
    }
  }
  for (const h of (env.ADMIN_HOSTS ?? '').split(',')) if (h.trim()) out.add(norm(h));
  return out;
}

export const rangeOf = (v: string | null): 7 | 30 | 90 => (v === '7' ? 7 : v === '90' ? 90 : 30);

export async function analyticsReport(env: AudienceEnv, rangeIn: number, site: string | null, now = new Date()) {
  const range = rangeIn === 7 || rangeIn === 90 ? rangeIn : 30;
  const configured = await analyticsConfigured(env, site);
  const end = utcDay(now);
  const start = addDays(end, -(range - 1));
  const prevEnd = addDays(start, -1);
  const prevStart = addDays(prevEnd, -(range - 1));
  const siteSql = site ? ' AND site_code = ?' : '';
  const sb = site ? [site] : [];
  const db = env.DB;
  const [days, sources, pages, bySite, refreshed, through] = await Promise.all([
    db.prepare(`SELECT date, SUM(views) AS views, SUM(visits) AS visits FROM analytics_daily WHERE date >= ? AND date <= ?${siteSql} GROUP BY date`).bind(prevStart, end, ...sb).all<{ date: string; views: number; visits: number }>(),
    db.prepare(`SELECT referer_host, SUM(visits) AS visits, SUM(views) AS views FROM analytics_daily WHERE date >= ? AND date <= ?${siteSql} GROUP BY referer_host ORDER BY visits DESC LIMIT 200`).bind(start, end, ...sb).all<{ referer_host: string; visits: number; views: number }>(),
    db.prepare(`SELECT site_code, path, SUM(views) AS views, SUM(visits) AS visits FROM analytics_daily WHERE date >= ? AND date <= ?${siteSql} GROUP BY site_code, path ORDER BY views DESC LIMIT 20`).bind(start, end, ...sb).all<{ site_code: string; path: string; views: number; visits: number }>(),
    db.prepare(`SELECT site_code, SUM(CASE WHEN date >= ? THEN views END) AS views, SUM(CASE WHEN date >= ? THEN visits END) AS visits, SUM(CASE WHEN date < ? THEN visits END) AS prev_visits FROM analytics_daily WHERE date >= ? AND date <= ?${siteSql} GROUP BY site_code`).bind(start, start, start, prevStart, end, ...sb).all<{ site_code: string; views: number | null; visits: number | null; prev_visits: number | null }>(),
    metaGet(db, 'analytics_last_refresh_utc'),
    db.prepare('SELECT MAX(date) AS d FROM analytics_daily').first<{ d: string | null }>(),
  ]);
  const own = await ownHosts(env);
  const sum = (rows: { views: number; visits: number }[]) => rows.reduce((a, r) => ({ views: a.views + r.views, visits: a.visits + r.visits }), { views: 0, visits: 0 });
  const cur = days.results.filter((d) => d.date >= start);
  const prev = days.results.filter((d) => d.date < start);
  const byDate = new Map(cur.map((d) => [d.date, d]));
  const daily = Array.from({ length: range }, (_, i) => {
    const date = addDays(start, i);
    const d = byDate.get(date);
    // A day with no rows is "no data" (null, drawn as a gap), never a measured 0.
    return { date, views: d?.views ?? null, visits: d?.visits ?? null };
  });
  const prevByDate = new Map(prev.map((d) => [d.date, d]));
  const prev_daily = Array.from({ length: range }, (_, i) => {
    const date = addDays(prevStart, i);
    const d = prevByDate.get(date);
    return { date, views: d?.views ?? null, visits: d?.visits ?? null };
  });
  const external = sources.results.filter((s) => !own.has(norm(s.referer_host)));
  const totalVisits = external.reduce((n, s) => n + s.visits, 0);
  const merged = new Map<string, number>();
  for (const s of external) merged.set(s.referer_host || DIRECT, (merged.get(s.referer_host || DIRECT) ?? 0) + s.visits);
  return {
    ok: true,
    configured,
    range,
    from: start,
    to: end,
    totals: sum(cur),
    prev_totals: sum(prev),
    by_site: bySite.results.map((s) => ({ site: s.site_code, views: s.views ?? 0, visits: s.visits ?? 0, prev_visits: s.prev_visits ?? 0 })),
    daily,
    prev_daily,
    sources: [...merged].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([referer_host, visits]) => ({ referer_host, visits, share: totalVisits ? visits / totalVisits : 0 })),
    top_pages: pages.results.map((p) => ({ site: p.site_code, path: p.path, views: p.views, visits: p.visits })),
    refreshed_at: refreshed,
    data_through: through?.d ?? null,
  };
}

export const analyticsModule: AdminModule = async (req, rawEnv, _ctx, actorIn) => {
  const env = rawEnv as AudienceEnv;
  const url = new URL(req.url);
  const seg = route(url.pathname, 'analytics');
  if (!seg) return null;
  const who = needActor(actorIn);
  if (who instanceof Response) return who;
  const m = req.method;
  const path = seg.join('/');
  if (path === '') return m === 'GET' ? json(await analyticsReport(env, rangeOf(url.searchParams.get('range')), url.searchParams.get('site'))) : methodNotAllowed();
  if (path === 'refresh') return m === 'POST' ? json(await refreshAnalytics(env, { actor: who })) : methodNotAllowed();
  if (path === 'visitors') return m === 'GET' ? json(await visitorsReport(env, rangeOf(url.searchParams.get('range')), url.searchParams.get('site'))) : methodNotAllowed();
  if (path === 'visitors/refresh') return m === 'POST' ? json(await refreshVisits(env, { actor: who })) : methodNotAllowed();
  return bad(404, 'not_found');
};
