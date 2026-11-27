/**
 * Visitors: Core Web Vitals p75 and device / browser / OS / country breakdowns, pulled from Cloudflare Web
 * Analytics GraphQL into visit_daily_vitals, visit_daily_dim and visit_daily_path_vitals. No beacon needed.
 * A day counts as rolled up once its visit_daily_vitals row exists; only complete UTC days are pulled, newest first,
 * at most MAX_DAYS_PER_RUN per site per run (the daily cron catches the rest up).
 *   GET /api/analytics/visitors?range&site     POST /api/analytics/visitors/refresh
 *
 * Optional beacon rollup (`rollupBeacon`) and 404 suggestions (`notFoundSuggestions`) read Analytics Engine SQL.
 * Analytics Engine data point layouts (written by the site Worker, Phase L):
 *   visit beacon (only when config visits.beacon_sample_rate > 0):
 *     index1 site_code
 *     blob1 path, 2 device, 3 screen_band, 4 browser, 5 browser_major, 6 os, 7 lang, 8 scheme, 9 referrer_host,
 *       10 page_load_uuid, 11 is_test ('0'|'1')          ('' = unknown)
 *     double1 lcp_ms, 2 inp_ms, 3 cls, 4 fcp_ms, 5 ttfb_ms        (-1 = not measured)
 *   404 log (sampled, one point per not-found request):
 *     index1 'notfound'
 *     blob1 path (no query, <= 200 chars), 2 site_code, 3 referrer_host, 4 is_test ('0'|'1')
 *     double1 1
 */
import { utcDay } from '@tpl/core/time';
import { auditStmt, IDENT, runBatch } from '../../data.ts';
import { addDays, aeSql, gql, hasCf, sqlQuote, type FetchLike } from './cf.ts';
import type { AudienceEnv } from './env.ts';
import { metaGet, metaUpsert } from './util.ts';

export const VITAL_METRICS = ['lcp', 'inp', 'cls', 'fcp', 'ttfb'] as const;
export type VitalMetric = (typeof VITAL_METRICS)[number];
/** Good / poor edges (Google): at or under the first is good, over the second is poor. ms, except cls. */
export const VITAL_THRESHOLDS: Record<VitalMetric, readonly [number, number]> = { lcp: [2500, 4000], inp: [200, 500], cls: [0.1, 0.25], fcp: [1800, 3000], ttfb: [800, 1800] };
export const vitalRating = (m: VitalMetric, v: number): 'good' | 'needs_work' | 'poor' => (v <= VITAL_THRESHOLDS[m][0] ? 'good' : v <= VITAL_THRESHOLDS[m][1] ? 'needs_work' : 'poor');

const BACK_DAYS = 14;
const MAX_DAYS_PER_RUN = 3;
const MAX_VALUES_PER_DIMENSION = 12;
const MAX_PATHS = 20;

/** Cloudflare GraphQL field names in one place (Web Analytics datasets). */
const Q = {
  vitals: 'rumWebVitalsEventsAdaptiveGroups',
  loads: 'rumPageloadEventsAdaptiveGroups',
  quantile: { lcp: 'largestContentfulPaintP75', inp: 'interactionToNextPaintP75', cls: 'cumulativeLayoutShiftP75', fcp: 'firstContentfulPaintP75', ttfb: 'timeToFirstByteP75' } satisfies Record<VitalMetric, string>,
  dim: { device: 'deviceType', browser: 'userAgentBrowser', os: 'userAgentOS', country: 'countryName' },
};
export const DIMENSION_CODES = ['device', 'browser', 'os', 'country'] as const;
type Dim = (typeof DIMENSION_CODES)[number];

const dayQuery = `query($a:string!,$s:string!,$d:Date!){viewer{accounts(filter:{accountTag:$a}){
  totals:${Q.vitals}(limit:1,filter:{siteTag:$s,date:$d}){count quantiles{${Object.values(Q.quantile).join(' ')}}}
  pages:${Q.vitals}(limit:${MAX_PATHS},orderBy:[count_DESC],filter:{siteTag:$s,date:$d}){count quantiles{${Q.quantile.lcp}} dimensions{requestPath}}
  ${DIMENSION_CODES.map((d) => `${d}:${Q.loads}(limit:100,orderBy:[count_DESC],filter:{siteTag:$s,date:$d}){count dimensions{${Q.dim[d]}}}`).join('\n  ')}
}}}`;

interface Quantiles {
  [k: string]: number | null | undefined;
}
interface DayData {
  totals?: { count: number; quantiles?: Quantiles }[];
  pages?: { count: number; quantiles?: Quantiles; dimensions: { requestPath: string | null } }[];
  [dim: string]: unknown;
}
export interface DayRollup {
  views: number;
  p75: Record<VitalMetric, number | null>;
  dims: Record<Dim, { value: string; views: number }[]>;
  paths: { path: string; views: number; lcp: number | null }[];
}

const round = (m: VitalMetric, v: number | null | undefined): number | null => (v === null || v === undefined || !Number.isFinite(v) ? null : m === 'cls' ? Math.round(v * 1000) / 1000 : Math.round(v));

/** Fold the long tail of a dimension into "other" (keeps the total) and keep the busiest values. */
export function foldValues(rows: { value: string; views: number }[], keep = MAX_VALUES_PER_DIMENSION): { value: string; views: number }[] {
  const by = [...rows].sort((a, b) => b.views - a.views);
  const kept = by.slice(0, keep);
  const rest = by.slice(keep).reduce((n, r) => n + r.views, 0);
  return rest ? [...kept, { value: 'other', views: rest }] : kept;
}

/** Map one day's GraphQL answer to the rows we store. */
export function mapDay(d: DayData): DayRollup {
  const t = d.totals?.[0];
  const p75 = Object.fromEntries(VITAL_METRICS.map((m) => [m, round(m, t?.quantiles?.[Q.quantile[m]])])) as Record<VitalMetric, number | null>;
  const dims = Object.fromEntries(
    DIMENSION_CODES.map((c) => {
      const field = Q.dim[c];
      const rows = ((d[c] as { count: number; dimensions: Record<string, string | null> }[] | undefined) ?? []).map((r) => ({ value: (r.dimensions[field] ?? '').toLowerCase() || 'unknown', views: r.count }));
      const merged = new Map<string, number>();
      for (const r of rows) merged.set(r.value, (merged.get(r.value) ?? 0) + r.views);
      return [c, foldValues([...merged].map(([value, views]) => ({ value, views })))];
    }),
  ) as DayRollup['dims'];
  const paths = (d.pages ?? []).map((p) => ({ path: p.dimensions.requestPath || '/', views: p.count, lcp: round('lcp', p.quantiles?.[Q.quantile.lcp]) }));
  return { views: t?.count ?? 0, p75, dims, paths };
}

export interface VisitsResult {
  ok: boolean;
  configured: boolean;
  skipped?: 'not_configured';
  days: { site: string; date: string }[];
  rows: number;
  error?: string;
}

export async function refreshVisits(env: AudienceEnv, opts: { fetchImpl?: FetchLike; now?: Date; actor?: string } = {}): Promise<VisitsResult> {
  const f = opts.fetchImpl ?? fetch;
  const now = opts.now ?? new Date();
  const actor = opts.actor ?? 'system:visits';
  if (!hasCf(env)) return { ok: false, configured: false, skipped: 'not_configured', days: [], rows: 0 };
  const sites = (await env.DB.prepare('SELECT site_code, site_tag FROM analytics_sites ORDER BY site_code').all<{ site_code: string; site_tag: string }>()).results;
  if (!sites.length) return { ok: false, configured: false, skipped: 'not_configured', days: [], rows: 0 };
  const today = utcDay(now);
  const oldest = addDays(today, -BACK_DAYS);
  const done: { site: string; date: string }[] = [];
  let rows = 0;
  const db = env.DB;
  try {
    for (const s of sites) {
      const have = new Set((await db.prepare('SELECT date FROM visit_daily_vitals WHERE site_code = ? AND date >= ?').bind(s.site_code, oldest).all<{ date: string }>()).results.map((r) => r.date));
      const missing = Array.from({ length: BACK_DAYS }, (_, i) => addDays(today, -(i + 1))).filter((d) => !have.has(d)).slice(0, MAX_DAYS_PER_RUN);
      for (const date of missing) {
        const data = await gql<{ viewer: { accounts: DayData[] } }>(env, dayQuery, { a: env.CF_ACCOUNT_ID, s: s.site_tag, d: date }, f);
        const day = mapDay(data.viewer.accounts[0] ?? {});
        const stmts: D1PreparedStatement[] = [
          db
            .prepare(
              `INSERT INTO visit_daily_vitals (date, site_code, views, lcp_p75_ms, inp_p75_ms, cls_p75, fcp_p75_ms, ttfb_p75_ms) VALUES (?,?,?,?,?,?,?,?)
               ON CONFLICT (date, site_code) DO UPDATE SET views = excluded.views, lcp_p75_ms = excluded.lcp_p75_ms, inp_p75_ms = excluded.inp_p75_ms, cls_p75 = excluded.cls_p75, fcp_p75_ms = excluded.fcp_p75_ms, ttfb_p75_ms = excluded.ttfb_p75_ms`,
            )
            .bind(date, s.site_code, day.views, day.p75.lcp, day.p75.inp, day.p75.cls, day.p75.fcp, day.p75.ttfb),
          db.prepare(`DELETE FROM visit_daily_dim WHERE date = ? AND site_code = ? AND dimension_code IN (${DIMENSION_CODES.map(() => '?').join(',')})`).bind(date, s.site_code, ...DIMENSION_CODES),
          db.prepare('DELETE FROM visit_daily_path_vitals WHERE date = ? AND site_code = ?').bind(date, s.site_code),
        ];
        for (const c of DIMENSION_CODES) for (const v of day.dims[c]) stmts.push(db.prepare('INSERT INTO visit_daily_dim (date, site_code, dimension_code, value, views) VALUES (?,?,?,?,?)').bind(date, s.site_code, c, v.value.slice(0, 100), v.views));
        for (const p of day.paths) stmts.push(db.prepare('INSERT INTO visit_daily_path_vitals (date, site_code, path, views, lcp_p75_ms) VALUES (?,?,?,?,?) ON CONFLICT (date, site_code, path) DO UPDATE SET views = views + excluded.views').bind(date, s.site_code, p.path.slice(0, 200), p.views, p.lcp));
        stmts.push(auditStmt(db, actor, 'visits.rollup_day', null, null, { site: s.site_code, date }));
        const r = await runBatch(db, stmts);
        if (r instanceof Response) return { ok: false, configured: true, days: done, rows, error: 'write_failed' };
        done.push({ site: s.site_code, date });
        rows += stmts.length - 3;
      }
    }
    await runBatch(db, [metaUpsert(db, 'visits_last_refresh_utc', now.toISOString())]);
  } catch (e) {
    return { ok: false, configured: true, days: done, rows, error: e instanceof Error ? e.message : String(e) };
  }
  return { ok: true, configured: true, days: done, rows };
}

export async function visitorsReport(env: AudienceEnv, rangeIn: number, site: string | null, now = new Date()) {
  const range = rangeIn === 7 || rangeIn === 90 ? rangeIn : 30;
  const end = utcDay(now);
  const start = addDays(end, -(range - 1));
  const db = env.DB;
  const sq = site ? ' AND site_code = ?' : '';
  const sb = site ? [site] : [];
  const weighted = (col: string) => `SUM(CASE WHEN ${col} IS NOT NULL THEN ${col} * views END) / SUM(CASE WHEN ${col} IS NOT NULL THEN views END)`;
  const [p75, daily, dims, pages, refreshed, through] = await Promise.all([
    db.prepare(`SELECT ${weighted('lcp_p75_ms')} AS lcp, ${weighted('inp_p75_ms')} AS inp, ${weighted('cls_p75')} AS cls, ${weighted('fcp_p75_ms')} AS fcp, ${weighted('ttfb_p75_ms')} AS ttfb, COALESCE(SUM(views), 0) AS views FROM visit_daily_vitals WHERE date >= ? AND date <= ?${sq}`).bind(start, end, ...sb).first<Record<string, number | null>>(),
    db.prepare(`SELECT date, SUM(views) AS views, ${weighted('lcp_p75_ms')} AS lcp_p75_ms FROM visit_daily_vitals WHERE date >= ? AND date <= ?${sq} GROUP BY date ORDER BY date`).bind(start, end, ...sb).all(),
    db.prepare(`SELECT dimension_code, value, SUM(views) AS views FROM visit_daily_dim WHERE date >= ? AND date <= ?${sq} GROUP BY dimension_code, value ORDER BY views DESC`).bind(start, end, ...sb).all<{ dimension_code: string; value: string; views: number }>(),
    db.prepare(`SELECT site_code, path, SUM(views) AS views, ${weighted('lcp_p75_ms')} AS lcp_p75_ms FROM visit_daily_path_vitals WHERE date >= ? AND date <= ?${sq} GROUP BY site_code, path ORDER BY views DESC LIMIT 20`).bind(start, end, ...sb).all(),
    metaGet(db, 'visits_last_refresh_utc'),
    db.prepare('SELECT MAX(date) AS d FROM visit_daily_vitals').first<{ d: string | null }>(),
  ]);
  const dimensions: Record<string, { value: string; views: number }[]> = {};
  for (const r of dims.results) {
    const list = (dimensions[r.dimension_code] ??= []);
    if (list.length < 10) list.push({ value: r.value, views: r.views });
  }
  const vitals = Object.fromEntries(
    VITAL_METRICS.map((m) => {
      const v = p75?.[m] ?? null;
      return [m, { p75: v === null ? null : round(m, v), rating: v === null ? null : vitalRating(m, v) }];
    }),
  );
  return { ok: true, configured: hasCf(env), range, from: start, to: end, views: p75?.views ?? 0, vitals, daily: daily.results, dimensions, top_pages: pages.results, refreshed_at: refreshed, data_through: through?.d ?? null };
}

// ---- optional beacon rollup (off by default) ----------------------------------------------------------------------

const BEACON_DIMS: { code: string; blob: number }[] = [
  { code: 'screen_band', blob: 3 },
  { code: 'lang', blob: 7 },
  { code: 'scheme', blob: 8 },
];

/**
 * Roll yesterday's sampled beacon points (Analytics Engine) into visit_daily_dim for the dimensions Web Analytics does
 * not give (screen band, language, colour scheme). Does nothing unless the VISITS binding exists and
 * BEACON_SAMPLE_RATE > 0. Needs AE_DATASET (the dataset name) and the analytics token.
 */
export async function rollupBeacon(env: AudienceEnv, opts: { fetchImpl?: FetchLike; now?: Date } = {}): Promise<{ ok: boolean; skipped?: 'off' | 'not_configured'; rows: number }> {
  const rate = Number(env.BEACON_SAMPLE_RATE ?? 0);
  if (!env.VISITS || !(rate > 0)) return { ok: true, skipped: 'off', rows: 0 };
  if (!hasCf(env) || !env.AE_DATASET || !IDENT.test(env.AE_DATASET)) return { ok: false, skipped: 'not_configured', rows: 0 };
  const f = opts.fetchImpl ?? fetch;
  const day = addDays(utcDay(opts.now ?? new Date()), -1);
  const window = `timestamp >= toDateTime(${sqlQuote(`${day} 00:00:00`)}) AND timestamp < toDateTime(${sqlQuote(`${addDays(day, 1)} 00:00:00`)})`;
  const db = env.DB;
  const stmts: D1PreparedStatement[] = [];
  for (const d of BEACON_DIMS) {
    const rows = await aeSql<{ site: string; value: string; views: number | string }>(env, `SELECT index1 AS site, blob${d.blob} AS value, sum(_sample_interval) AS views FROM ${env.AE_DATASET} WHERE ${window} AND blob11 = '0' AND blob${d.blob} != '' GROUP BY site, value ORDER BY views DESC LIMIT 200`, f);
    for (const r of rows) stmts.push(db.prepare('INSERT INTO visit_daily_dim (date, site_code, dimension_code, value, views) VALUES (?,?,?,?,?) ON CONFLICT (date, site_code, dimension_code, value) DO UPDATE SET views = excluded.views').bind(day, r.site, d.code, String(r.value).slice(0, 100), Math.round(Number(r.views))));
  }
  if (!stmts.length) return { ok: true, rows: 0 };
  const r = await runBatch(db, stmts);
  return { ok: !(r instanceof Response), rows: stmts.length };
}

// ---- 404 suggestions for the redirects editor ---------------------------------------------------------------------

export interface NotFoundSuggestion {
  site: string;
  path: string;
  hits: number;
}

/**
 * The most requested paths that returned 404 in the last 30 days (sampled; hits are `sum(_sample_interval)`), busiest
 * first, test traffic excluded. Layout: see the header. Returns [] when Analytics Engine SQL is not configured.
 */
export async function notFoundSuggestions(env: AudienceEnv, fetchImpl: FetchLike = fetch, limit = 50): Promise<NotFoundSuggestion[]> {
  if (!hasCf(env) || !env.AE_DATASET || !IDENT.test(env.AE_DATASET)) return [];
  const rows = await aeSql<{ site: string; path: string; hits: number | string }>(
    env,
    `SELECT blob2 AS site, blob1 AS path, sum(_sample_interval) AS hits FROM ${env.AE_DATASET} WHERE index1 = 'notfound' AND blob4 = '0' AND timestamp > NOW() - INTERVAL '30' DAY GROUP BY site, path ORDER BY hits DESC LIMIT ${Math.min(200, Math.max(1, Math.floor(limit)))}`,
    fetchImpl,
  );
  return rows.filter((r) => typeof r.path === 'string' && r.path.startsWith('/')).map((r) => ({ site: r.site, path: r.path, hits: Math.round(Number(r.hits)) }));
}
