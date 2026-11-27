import type { AdminModule } from '../../modules.ts';
import { json, route } from '../../data.ts';
import type { OpsEnv } from './env.ts';
import { deps, guard, isoDaysAgo } from './util.ts';

interface Call {
  tool_code: string;
  status_code: string;
  duration_ms: number;
  at_utc: string;
}

/** Nearest-rank percentile of an ascending list; null for an empty list. */
export function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!;
}

function stats(calls: Call[]) {
  const d = calls.map((c) => c.duration_ms).sort((a, b) => a - b);
  return { calls: calls.length, errors: calls.filter((c) => c.status_code !== 'ok').length, p50_ms: percentile(d, 50), p95_ms: percentile(d, 95) };
}

/** GET /api/mcp-usage: per tool, last 7 and 30 days. */
export const mcpUsage: AdminModule = async (req, env, _ctx, actor) => {
  const seg = route(new URL(req.url).pathname, 'mcp-usage');
  if (!seg) return null;
  const g = guard(req, actor, ['GET']);
  if (g) return g;
  if (seg.length) return null;
  const now = deps.now();
  const since30 = isoDaysAgo(now, 30);
  const since7 = isoDaysAgo(now, 7);
  // Row cap keeps one request bounded; MCP volume is low (a person and an assistant).
  const calls = (await (env as OpsEnv).DB.prepare('SELECT tool_code, status_code, duration_ms, at_utc FROM mcp_tool_call WHERE at_utc >= ? ORDER BY mcp_tool_call_key DESC LIMIT 20000').bind(since30).all<Call>()).results;
  const tools = [...new Set(calls.map((c) => c.tool_code))].sort();
  return json({
    ok: true,
    truncated: calls.length >= 20000,
    totals: { last_7d: stats(calls.filter((c) => c.at_utc >= since7)), last_30d: stats(calls) },
    tools: tools.map((t) => {
      const mine = calls.filter((c) => c.tool_code === t);
      return { tool: t, last_7d: stats(mine.filter((c) => c.at_utc >= since7)), last_30d: stats(mine) };
    }),
  });
};
