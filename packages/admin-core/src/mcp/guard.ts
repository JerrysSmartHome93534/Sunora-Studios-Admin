// MCP guards in one place: config from env, the in-process API call, the daily edit cap and the untrusted-text wrapper.
// Nothing here is optional; standards/MCP.md "Guards".

import { runChain, type AdminModule } from '../modules.ts';
import type { AdminEnv } from '../env.ts';

export const DEFAULT_DAILY_EDIT_CAP = 50;
export const DEFAULT_LIST_MAX = 50;
const LIST_MAX_CEILING = 200;

/** Which admin module owns each tool. A module set to false in MODULES drops its tools. */
export const TOOL_MODULE = {
  search_content: 'content',
  get_content: 'content',
  create_draft: 'content',
  update_draft: 'content',
  list_media: 'media',
  search_contacts: 'contacts',
  get_contact: 'contacts',
  list_messages: 'inbox',
  get_overview: 'overview',
  list_board: 'board',
  move_board_card: 'board',
} as const;
export type ToolName = keyof typeof TOOL_MODULE;

export interface McpConfig {
  serverName: string;
  version: string;
  dailyEditCap: number;
  listMax: number;
  modules: Record<string, boolean>;
}

const int = (v: string | undefined, dflt: number, min: number, max: number): number => {
  const n = v === undefined || v.trim() === '' ? NaN : Number(v);
  return Number.isInteger(n) && n >= min ? Math.min(n, max) : dflt;
};

/** MODULES is JSON of the config `modules` block. Missing or unreadable means every module is on; only an explicit false turns one off. */
function readModules(raw: string | undefined): Record<string, boolean> {
  if (!raw) return {};
  try {
    const v: unknown = JSON.parse(raw);
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter(([, on]) => typeof on === 'boolean')) as Record<string, boolean>;
  } catch {
    return {};
  }
}

export function readConfig(env: AdminEnv): McpConfig {
  return {
    serverName: env.MCP_SERVER_NAME?.trim() || 'admin',
    version: env.VERSION || '0',
    dailyEditCap: int(env.MCP_DAILY_EDIT_CAP, DEFAULT_DAILY_EDIT_CAP, 0, 100_000),
    listMax: int(env.MCP_LIST_MAX, DEFAULT_LIST_MAX, 1, LIST_MAX_CEILING),
    modules: readModules(env.MODULES),
  };
}

export const toolEnabled = (cfg: McpConfig, tool: ToolName): boolean => cfg.modules[TOOL_MODULE[tool]] !== false;

/** An expected refusal (cap reached). Logged as `denied`, not `error`. */
export class Denied extends Error {}
/** A message safe to show the assistant (API error code plus hints). Any other exception becomes "internal error". */
export class ToolError extends Error {}

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** The only API calls a tool may make. Publish, delete, trash, settings, menus and snippets are not on this list. */
const ALLOWED: readonly [string, RegExp][] = [
  ['GET', /^\/api\/content(\?.*)?$/],
  ['GET', /^\/api\/content\/[0-9a-f-]{36}$/],
  ['POST', /^\/api\/content$/],
  ['PATCH', /^\/api\/content\/[0-9a-f-]{36}$/],
  ['GET', /^\/api\/collections$/],
  ['GET', /^\/api\/media(\?.*)?$/],
  ['GET', /^\/api\/contacts(\?.*)?$/],
  ['GET', /^\/api\/contacts\/[0-9a-f-]{36}$/],
  ['GET', /^\/api\/inbox\/messages(\?.*)?$/],
  ['GET', /^\/api\/overview$/],
  ['GET', /^\/api\/board(\?.*)?$/],
  ['POST', /^\/api\/board\/cards\/[0-9a-f-]{36}\/move$/],
];

export interface Api {
  call(method: string, pathAndQuery: string, body?: unknown): Promise<Row>;
}

/** Calls an existing /api handler in-process as `actor`. A non-2xx answer becomes a ToolError, with the row_version hint on a stale write. */
export function inProcessApi(chain: readonly AdminModule[], env: AdminEnv, ctx: ExecutionContext, actor: string): Api {
  return {
    async call(method, pathAndQuery, body) {
      if (!ALLOWED.some(([m, re]) => m === method && re.test(pathAndQuery))) throw new Error(`mcp: route not allowed: ${method} ${pathAndQuery.split('?')[0]}`);
      const init: RequestInit = { method, headers: { 'content-type': 'application/json' } };
      if (body !== undefined) init.body = JSON.stringify(body);
      const res = await runChain(chain, new Request(`https://admin.internal${pathAndQuery}`, init), env, ctx, actor);
      if (!res) throw new ToolError('not_found');
      const data = (await res.json().catch(() => ({}))) as Row;
      if (!res.ok) {
        const issues = Array.isArray(data.issues) ? ` (${(data.issues as Row[]).slice(0, 8).map((i) => `${i.path}: ${i.message}`).join('; ')})` : '';
        const stale = data.error === 'stale_row_version' ? ' - someone changed it; read it again for the current row_version, then retry' : '';
        const rv = data.row_version === undefined ? '' : ` (current row_version ${data.row_version})`;
        throw new ToolError(`${data.error ?? `http_${res.status}`}${issues}${stale}${rv}`);
      }
      return data;
    },
  };
}

/**
 * Assistant writes so far this UTC day: content_item_log rows with modified_by LIKE 'assistant:%' (every create and every
 * edit, one row each) plus audit_log rows for assistant board writes (`board.*`; cards have no revision log).
 * The cap is checked before a write and passes while the count is below it, so a cap of 50 allows exactly 50 writes.
 */
export async function assistantWritesToday(db: D1Database, now: Date = new Date()): Promise<number> {
  const since = `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
  const r = await db
    .prepare(
      `SELECT (SELECT count(*) FROM content_item_log WHERE modified_by LIKE 'assistant:%' AND created_at_utc >= ?1)
            + (SELECT count(*) FROM audit_log WHERE actor LIKE 'assistant:%' AND action_code LIKE 'board.%' AND at_utc >= ?1) AS n`,
    )
    .bind(since)
    .first<{ n: number }>();
  return r?.n ?? 0;
}

export async function checkEditCap(db: D1Database, cap: number): Promise<void> {
  if ((await assistantWritesToday(db)) >= cap) throw new Denied(`Daily limit of ${cap} assistant edits reached. Try again tomorrow UTC, or edit in the admin console.`);
}

/** Text a visitor wrote goes to the model only inside {untrusted_text}. Strings, and every leaf of an object or array, are wrapped. */
export function untrusted(v: unknown): unknown {
  if (v === null || v === undefined || v === '') return v ?? null;
  if (Array.isArray(v)) return v.map(untrusted);
  if (typeof v === 'object') return Object.fromEntries(Object.entries(v as Row).map(([k, x]) => [k, untrusted(x)]));
  return { untrusted_text: String(v) };
}
