/**
 * Shared data layer for every admin module. One contract, used everywhere:
 *  - UPDATEs go through `updateRow`, which ALWAYS sets `row_version = <expected>` so the Phase D trigger can refuse a
 *    stale write (`stale_row_version` -> 409). Never hand-write an UPDATE on an editable table.
 *  - Every write is paired with an `audit_log` row in the same `db.batch()` (`auditStmt`).
 *  - Errors from SQL triggers map to HTTP codes in one place (`sqlErrorResponse`).
 *  - Request bodies are parsed with zod (`readBody`); unknown keys are an error.
 */
import { json, jsonError } from '@tpl/core/http';
import { z } from 'zod';

export const IDENT = /^[a-z][a-z0-9_]*$/;

function ident(name: string): string {
  if (!IDENT.test(name)) throw new Error(`bad identifier: ${name}`);
  return name;
}

/** UPDATE <table> SET <cols>, modified_by = ?, row_version = ?expected WHERE <uuidCol> = ? (trigger bumps the version). */
export function updateRow(
  db: D1Database,
  table: string,
  uuidCol: string,
  uuid: string,
  expectedVersion: number,
  set: Record<string, unknown>,
  actor: string,
): D1PreparedStatement {
  const cols = Object.keys(set).map(ident);
  if (cols.includes('row_version') || cols.includes('modified_by')) throw new Error('updateRow sets row_version and modified_by itself');
  const assignments = [...cols.map((c) => `${c} = ?`), 'modified_by = ?', 'row_version = ?'].join(', ');
  const sql = `UPDATE ${ident(table)} SET ${assignments} WHERE ${ident(uuidCol)} = ?`;
  return db.prepare(sql).bind(...cols.map((c) => toSql(set[c])), actor, expectedVersion, uuid);
}

/** An audit_log row for the same batch as the change it describes. */
export function auditStmt(
  db: D1Database,
  actor: string,
  action: string,
  table: string | null,
  rowUuid: string | null,
  detail: Record<string, unknown> = {},
  isTest = false,
): D1PreparedStatement {
  return db
    .prepare('INSERT INTO audit_log (actor, action_code, table_name, row_uuid, detail_json, is_test) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(actor, action, table, rowUuid, JSON.stringify(detail), isTest ? 1 : 0);
}

/** JSON columns are stored as text; booleans as 0/1; undefined as NULL. */
export function toSql(v: unknown): unknown {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  return v;
}

/** Map SQL trigger/constraint errors to HTTP responses; anything else is rethrown (-> 500, logged). */
export function sqlErrorResponse(e: unknown): Response {
  const msg = e instanceof Error ? e.message : String(e);
  if (msg.includes('stale_row_version')) return jsonError(409, 'stale_row_version');
  if (msg.includes('no_hard_delete')) return jsonError(409, 'no_hard_delete');
  if (msg.includes('append_only')) return jsonError(409, 'append_only');
  if (msg.includes('UNIQUE constraint failed')) return jsonError(409, 'conflict');
  if (msg.includes('CHECK constraint failed')) return jsonError(422, 'invalid');
  if (msg.includes('FOREIGN KEY constraint failed')) return jsonError(422, 'invalid_reference');
  const known = /RAISE|ABORT/.test(msg) ? msg.match(/([a-z_]{4,})\s*$/)?.[1] : undefined;
  if (known) return jsonError(409, known);
  throw e;
}

/** Run a batch and translate trigger errors. */
export async function runBatch(db: D1Database, stmts: D1PreparedStatement[]): Promise<D1Result[] | Response> {
  try {
    return await db.batch(stmts);
  } catch (e) {
    return sqlErrorResponse(e);
  }
}

/** Parse a JSON body with a strict zod schema; returns the data or a 400/422 Response. */
export async function readBody<T extends z.ZodType>(req: Request, schema: T): Promise<z.infer<T> | Response> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return jsonError(400, 'invalid_json');
  }
  const r = schema.safeParse(raw);
  if (!r.success) return json({ ok: false, error: 'invalid', issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }, { status: 422 });
  return r.data;
}

/** Paging: ?limit (1..200, default 50) and ?cursor (opaque, the last key seen). */
export function paging(url: URL, max = 200): { limit: number; cursor: number | null } {
  const limit = Math.min(max, Math.max(1, Number(url.searchParams.get('limit') ?? 50) || 50));
  const c = url.searchParams.get('cursor');
  return { limit, cursor: c && /^\d+$/.test(c) ? Number(c) : null };
}

/** Matches "/api/<base>" and "/api/<base>/..."; returns the remaining segments or null. */
export function route(pathname: string, base: string): string[] | null {
  const prefix = `/api/${base}`;
  if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return null;
  return pathname.slice(prefix.length).split('/').filter(Boolean);
}

export const isTestActor = (actor: string | null): boolean => actor === null ? false : actor.endsWith('@example.test');

export { json, jsonError };
