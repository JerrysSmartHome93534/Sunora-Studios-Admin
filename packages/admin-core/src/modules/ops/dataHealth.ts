import type { AdminModule } from '../../modules.ts';
import { json, route } from '../../data.ts';
import type { OpsEnv } from './env.ts';
import { dateDaysAgo, deps, guard, isoDaysAgo, utcDate } from './util.ts';

const SAFE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SHADOW_SUFFIX = /_(data|idx|content|docsize|config)$/;

/** User tables from sqlite_master: never a hard-coded list. Skips sqlite_*, Cloudflare _cf_*, and FTS shadow tables. */
export async function listTables(db: D1Database): Promise<string[]> {
  const rows = (await db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name").all<{ name: string; sql: string | null }>()).results;
  const virtual = rows.filter((r) => /^\s*CREATE\s+VIRTUAL\s+TABLE/i.test(r.sql ?? '')).map((r) => r.name);
  return rows
    .map((r) => r.name)
    .filter((n) => !n.startsWith('sqlite_') && !n.startsWith('_cf_') && SAFE_NAME.test(n))
    .filter((n) => !virtual.some((v) => n.startsWith(`${v}_`) && SHADOW_SUFFIX.test(n)));
}

export async function tableCounts(db: D1Database): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of await listTables(db)) out[t] = (await db.prepare(`SELECT count(*) AS n FROM "${t}"`).first<{ n: number }>())?.n ?? 0;
  return out;
}

/** GET /api/data-health */
export const dataHealth: AdminModule = async (req, env, _ctx, actor) => {
  const seg = route(new URL(req.url).pathname, 'data-health');
  if (!seg) return null;
  const g = guard(req, actor, ['GET']);
  if (g) return g;
  if (seg.length) return null;
  const db = (env as OpsEnv).DB;
  const now = deps.now();

  const counts = await tableCounts(db);
  const snaps = (await db.prepare('SELECT snapshot_date, table_name, row_count FROM table_count_snapshot WHERE snapshot_date >= ? ORDER BY snapshot_date').bind(dateDaysAgo(now, 14)).all<{ snapshot_date: string; table_name: string; row_count: number }>()).results;
  const trend: Record<string, { date: string; row_count: number }[]> = {};
  for (const s of snaps) (trend[s.table_name] ??= []).push({ date: s.snapshot_date, row_count: s.row_count });
  const tables = Object.entries(counts).map(([table, row_count]) => {
    const prior = (trend[table] ?? []).filter((p) => p.date < utcDate(now)).pop();
    return { table, row_count, previous: prior ?? null, delta: prior ? row_count - prior.row_count : null };
  });

  const failures = (
    await db
      .prepare("SELECT job_run_key, job_code, status_code, rows_written, detail_text, started_at_utc, finished_at_utc FROM job_run WHERE status_code = 'error' AND started_at_utc >= ? ORDER BY job_run_key DESC LIMIT 50")
      .bind(isoDaysAgo(now, 7))
      .all()
  ).results;

  const days = new Set((await db.prepare('SELECT DISTINCT date FROM analytics_daily ORDER BY date').all<{ date: string }>()).results.map((r) => r.date));
  const gaps: string[] = [];
  if (days.size) {
    const first = [...days][0]!;
    const yesterday = dateDaysAgo(now, 1);
    for (let d = new Date(`${first}T00:00:00Z`); utcDate(d) <= yesterday && gaps.length < 90; d = new Date(d.getTime() + 86400000)) {
      if (!days.has(utcDate(d))) gaps.push(utcDate(d));
    }
  }
  return json({ ok: true, generated_at: now.toISOString(), tables, trend, job_failures_7d: failures, analytics_gaps: gaps });
};
