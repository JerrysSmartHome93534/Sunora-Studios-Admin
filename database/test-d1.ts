import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { memoryBucket } from './test-r2.ts';

/** Ported from website_armando_rivera/database/test-d1.ts. Unit tests never touch Cloudflare. */
const dir = new URL('./migrations/', import.meta.url);
export const migrations = readdirSync(dir).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort();

export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  success: true;
  meta: { changes: number; last_row_id: number; rows_read: number; rows_written: number; duration: number };
}
export interface D1Stmt {
  bind(...values: unknown[]): D1Stmt;
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
  raw<T = unknown[]>(): Promise<T[]>;
}
export interface D1Like {
  prepare(query: string): D1Stmt;
  batch(statements: D1Stmt[]): Promise<D1Result[]>;
  exec(query: string): Promise<{ count: number; duration: number }>;
}

/** Run a SQL file's text (a migration or a seed) on the open database. */
export const applySql = (sql: DatabaseSync, text: string): void => sql.exec(text);

/** Fresh in-memory database with the real migrations. `stopBefore` (e.g. '0005') holds later ones until `migrateRest()`. */
export function makeDb(stopBefore?: string): { db: D1Like; sql: DatabaseSync; migrateRest: () => void } {
  const sql = new DatabaseSync(':memory:');
  // D1 runs with foreign keys on and recursive triggers off; say so explicitly rather than trust node defaults.
  sql.exec('PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = OFF;');
  const held = (f: string) => stopBefore !== undefined && f >= stopBefore;
  const run = (keep: (f: string) => boolean) => migrations.filter(keep).forEach((f) => applySql(sql, readFileSync(new URL(f, dir), 'utf8')));
  run((f) => !held(f));
  return { db: d1Of(sql), sql, migrateRest: () => run(held) };
}

/** D1 errors arrive as `D1_ERROR: <sqlite message>`; match RAISE codes with `includes('stale_row_version')`. */
const d1Error = (e: unknown) => new Error(`D1_ERROR: ${e instanceof Error ? e.message : String(e)}`);

/** Binding values the way D1 converts them: booleans to 0/1, undefined refused, at most 100 per statement. */
function toSql(values: unknown[]): SQLInputValue[] {
  if (values.length > 100) throw d1Error('too many SQL variables (D1 allows 100 bound parameters)');
  return values.map((v) => {
    if (v === undefined) throw d1Error("D1_TYPE_ERROR: Type 'undefined' not supported for value 'undefined'");
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v === null || typeof v === 'number' || typeof v === 'bigint' || typeof v === 'string' || v instanceof Uint8Array) return v;
    if (v instanceof ArrayBuffer) return new Uint8Array(v);
    throw d1Error(`D1_TYPE_ERROR: Type '${typeof v}' not supported`);
  });
}

/** D1 binding over an open node:sqlite database. */
export function d1Of(sql: DatabaseSync): D1Like {
  const stmt = (q: string, args: unknown[] = []): D1Stmt & { exec: () => D1Result } => {
    const exec = (): D1Result => {
      const bound = toSql(args);
      // Like D1: LIKE/GLOB patterns over 50 bytes throw (SQLITE_LIMIT_LIKE_PATTERN_LENGTH).
      if (/\b(LIKE|GLOB)\b/i.test(q) && bound.some((x) => typeof x === 'string' && new TextEncoder().encode(x).length > 50))
        throw d1Error('LIKE or GLOB pattern too complex: SQLITE_ERROR');
      const t = performance.now();
      try {
        const s = sql.prepare(q);
        const meta = (changes: number, last: number) => ({ changes, last_row_id: last, rows_read: 0, rows_written: changes, duration: performance.now() - t });
        if (s.columns().length) {
          const results = s.all(...bound) as Record<string, unknown>[];
          return { results, success: true, meta: meta(0, 0) };
        }
        const r = s.run(...bound);
        return { results: [], success: true, meta: meta(Number(r.changes), Number(r.lastInsertRowid)) };
      } catch (e) {
        throw d1Error(e);
      }
    };
    return {
      bind: (...a: unknown[]) => stmt(q, a),
      run: async <T,>() => exec() as unknown as D1Result<T>,
      all: async <T,>() => exec() as unknown as D1Result<T>,
      first: async <T,>(column?: string) => {
        const row = exec().results[0];
        if (row === undefined) return null;
        if (column === undefined) return row as T;
        if (!(column in row)) throw d1Error(`D1_COLUMN_NOTFOUND: Column not found (${column})`);
        return row[column] as T;
      },
      raw: async <T,>() => exec().results.map((r) => Object.values(r)) as T[],
      exec,
    };
  };
  return {
    prepare: (q: string) => stmt(q),
    // Like D1: a batch is one transaction; any failing statement rolls back the whole batch.
    batch: async (ss: D1Stmt[]) => {
      sql.exec('BEGIN');
      try {
        const r = ss.map((s) => (s as D1Stmt & { exec: () => D1Result }).exec());
        sql.exec('COMMIT');
        return r;
      } catch (e) {
        sql.exec('ROLLBACK');
        throw e;
      }
    },
    exec: async (q: string) => {
      const t = performance.now();
      try {
        sql.exec(q);
      } catch (e) {
        throw d1Error(e);
      }
      return { count: q.split(';').filter((x) => x.trim()).length, duration: performance.now() - t };
    },
  };
}

/** Database + media bucket bindings for Worker tests (cast to the Worker's Env type there). */
export function makeEnv(stopBefore?: string) {
  const { db, sql, migrateRest } = makeDb(stopBefore);
  return { env: { DB: db, MEDIA: memoryBucket() }, sql, migrateRest };
}
