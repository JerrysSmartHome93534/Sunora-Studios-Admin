import type { AdminModule } from '../../modules.ts';
import { json, route } from '../../data.ts';
import { warnAt, writesPerDay, type OpsEnv } from './env.ts';
import { deps, fetchTimeout, guard, safe, utcDate } from './util.ts';

/** Workers Paid allowances per month, account-wide (standards/LIMITS.md). */
export const ALLOWANCES = [
  { code: 'worker_requests', label: 'Worker requests', allowance: 10_000_000 },
  { code: 'worker_cpu_ms', label: 'Worker CPU ms', allowance: 30_000_000 },
  { code: 'd1_rows_read', label: 'D1 rows read', allowance: 25_000_000_000 },
  { code: 'd1_rows_written', label: 'D1 rows written', allowance: 50_000_000 },
] as const;

const CACHE_KEY = 'budget_cache';
const CACHE_MS = 10 * 60 * 1000;
const GRAPHQL = 'https://api.cloudflare.com/client/v4/graphql';

const QUERY = `query Usage($acc: String!, $from: Time!, $to: Time!, $fromD: Date!, $toD: Date!) {
  viewer { accounts(filter: { accountTag: $acc }) {
    workers: workersInvocationsAdaptive(limit: 10000, filter: { datetime_geq: $from, datetime_leq: $to }) { sum { requests cpuTimeUs } }
    d1: d1AnalyticsAdaptiveGroups(limit: 10000, filter: { date_geq: $fromD, date_leq: $toD }) { sum { rowsRead rowsWritten } }
  } }
}`;

export interface UsageItem {
  code: string;
  label: string;
  used: number;
  allowance: number;
  fraction: number;
  warn: boolean;
}
export interface BudgetReport {
  configured: boolean;
  message?: string;
  error?: string;
  period?: { from: string; to: string };
  cached_at?: string;
  items: UsageItem[];
  warn: boolean;
  warn_at_fraction: number;
}

type Sum = Record<string, number | undefined>;
interface Gql {
  data?: { viewer?: { accounts?: { workers?: { sum?: Sum }[]; d1?: { sum?: Sum }[] }[] } };
  errors?: { message?: string }[];
}
const total = (rows: { sum?: Sum }[] | undefined, key: string): number => (rows ?? []).reduce((a, r) => a + (r.sum?.[key] ?? 0), 0);

async function fetchUsage(env: OpsEnv, now: Date): Promise<BudgetReport> {
  const warn = warnAt(env);
  const from = `${utcDate(now).slice(0, 7)}-01`;
  const base = { configured: true, warn_at_fraction: warn, period: { from, to: utcDate(now) } };
  try {
    const res = await fetchTimeout(GRAPHQL, {
      method: 'POST',
      headers: { authorization: `Bearer ${env.CF_API_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: QUERY, variables: { acc: env.CF_ACCOUNT_ID, from: `${from}T00:00:00Z`, to: now.toISOString(), fromD: from, toD: utcDate(now) } }),
    });
    const body = (await res.json()) as Gql;
    const acc = body.data?.viewer?.accounts?.[0];
    if (!res.ok || body.errors?.length || !acc) return { ...base, error: 'cloudflare_unavailable', items: [], warn: false };
    const used: Record<string, number> = {
      worker_requests: total(acc.workers, 'requests'),
      worker_cpu_ms: Math.round(total(acc.workers, 'cpuTimeUs') / 1000),
      d1_rows_read: total(acc.d1, 'rowsRead'),
      d1_rows_written: total(acc.d1, 'rowsWritten'),
    };
    const items = ALLOWANCES.map((a): UsageItem => {
      const fraction = used[a.code]! / a.allowance;
      return { ...a, used: used[a.code]!, fraction, warn: fraction >= warn - 1e-9 };
    });
    return { ...base, items, warn: items.some((i) => i.warn) };
  } catch {
    return { ...base, error: 'cloudflare_unavailable', items: [], warn: false };
  }
}

/** Cloudflare usage month to date vs Paid allowances; cached in meta for 10 minutes. `refresh` skips the cache. */
export async function budgetReport(env: OpsEnv, refresh = false): Promise<BudgetReport> {
  const warn = warnAt(env);
  if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID) return { configured: false, message: 'not configured: set CF_API_TOKEN and CF_ACCOUNT_ID', items: [], warn: false, warn_at_fraction: warn };
  const now = deps.now();
  if (!refresh) {
    const hit = await safe(async () => env.DB.prepare('SELECT value_text FROM meta WHERE meta_code = ?').bind(CACHE_KEY).first<{ value_text: string }>(), null);
    if (hit?.value_text) {
      try {
        const c = JSON.parse(hit.value_text) as { at_ms: number; report: BudgetReport };
        if (now.getTime() - c.at_ms < CACHE_MS) return { ...c.report, cached_at: new Date(c.at_ms).toISOString() };
      } catch {
        /* unreadable cache: refetch */
      }
    }
  }
  const report = await fetchUsage(env, now);
  if (!report.error) {
    await safe(
      async () =>
        env.DB.prepare("INSERT INTO meta (meta_code, value_text) VALUES (?, ?) ON CONFLICT (meta_code) DO UPDATE SET value_text = excluded.value_text, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')")
          .bind(CACHE_KEY, JSON.stringify({ at_ms: now.getTime(), report }))
          .run(),
      null,
    );
  }
  return report;
}

export async function purgeCounts(db: D1Database): Promise<{ pending: number; failed: number }> {
  const rows = (await db.prepare("SELECT status_code, count(*) AS n FROM purge_job WHERE status_code IN ('pending', 'running', 'failed') GROUP BY status_code").all<{ status_code: string; n: number }>()).results;
  const n = (s: string) => rows.find((r) => r.status_code === s)?.n ?? 0;
  return { pending: n('pending') + n('running'), failed: n('failed') };
}

/** This project's own D1 write meter (meta writes_today / writes_date) against budget.d1_writes_per_day. */
export async function writesToday(env: OpsEnv): Promise<{ used: number; limit: number; date: string }> {
  const today = utcDate(deps.now());
  const rows = (await env.DB.prepare("SELECT meta_code, value_text FROM meta WHERE meta_code IN ('writes_today', 'writes_date')").all<{ meta_code: string; value_text: string | null }>()).results;
  const get = (k: string) => rows.find((r) => r.meta_code === k)?.value_text ?? null;
  return { used: get('writes_date') === today ? Number(get('writes_today')) || 0 : 0, limit: writesPerDay(env), date: today };
}

/** GET /api/budget[?refresh=1] */
export const budget: AdminModule = async (req, env, _ctx, actor) => {
  const url = new URL(req.url);
  const seg = route(url.pathname, 'budget');
  if (!seg) return null;
  const g = guard(req, actor, ['GET']);
  if (g) return g;
  if (seg.length) return null;
  const e = env as OpsEnv;
  const report = await budgetReport(e, url.searchParams.get('refresh') === '1');
  const purge = await safe(() => purgeCounts(e.DB), { pending: 0, failed: 0 });
  const d1_writes_today = await safe(() => writesToday(e), { used: 0, limit: writesPerDay(e), date: utcDate(deps.now()) });
  return json({ ok: true, ...report, purge, d1_writes_today });
};
