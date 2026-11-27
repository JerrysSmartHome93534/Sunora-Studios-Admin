import { runChain } from '../../src/modules.ts';
import { audienceModules } from '../../src/modules/audience/index.ts';
import type { AudienceEnv } from '../../src/modules/audience/env.ts';

/** The Phase D stand-ins are Node-only modules: loaded at run time so `tsc` (Workers types) never reads them. */
export interface TestSql {
  prepare(q: string): { get(...a: unknown[]): unknown; run(...a: unknown[]): unknown; all(...a: unknown[]): unknown[] };
  exec(q: string): void;
}
export interface Bucket {
  objects: Map<string, unknown>;
  failPutAfter: number;
}
const root = new URL('../../../../database/', (import.meta as unknown as { url: string }).url).pathname;
const dyn = (f: string): Promise<unknown> => import(/* @vite-ignore */ `${root}${f}`);
const { fresh, addItem } = (await dyn('test/helpers.ts')) as { fresh: () => { db: unknown; sql: TestSql }; addItem: (sql: TestSql, i?: Record<string, unknown>) => { key: number; uuid: string } };
const { memoryBucket } = (await dyn('test-r2.ts')) as { memoryBucket: () => Bucket };

export const ACTOR = 'jerry@example.test';

export function setup(vars: Partial<AudienceEnv> = {}) {
  const { db, sql } = fresh();
  const bucket = memoryBucket();
  const env = { DB: db as D1Database, MEDIA: bucket as unknown as R2Bucket, ...vars } as AudienceEnv;
  const ctx = {} as ExecutionContext;
  /** Call the audience chain like the Worker does; a body that is a plain object is sent as JSON. */
  async function call(method: string, path: string, body?: unknown, actor: string | null = ACTOR) {
    const init: RequestInit = { method };
    if (body instanceof FormData) init.body = body;
    else if (typeof body === 'string') (init.body = body, (init.headers = { 'content-type': 'text/csv' }));
    else if (body !== undefined) (init.body = JSON.stringify(body), (init.headers = { 'content-type': 'application/json' }));
    const res = await runChain(audienceModules, new Request(`http://admin.test${path}`, init), env, ctx, actor);
    if (!res) throw new Error(`no module claimed ${method} ${path}`);
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  }
  const one = <T = Record<string, any>>(q: string, ...a: unknown[]) => sql.prepare(q).get(...a) as T;
  const all = <T = Record<string, any>>(q: string, ...a: unknown[]) => sql.prepare(q).all(...a) as T[];
  return { db, sql, env, bucket, call, one, all, addItem: (i: Record<string, unknown> = {}) => addItem(sql, i) };
}

/** Tiny files with real magic bytes. */
const MAGIC = {
  jpeg: [0xff, 0xd8, 0xff, 0xe0],
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  webp: [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
  pdf: [0x25, 0x50, 0x44, 0x46, 0x2d],
} as const;
export function bytes(kind: keyof typeof MAGIC, size = 32): Uint8Array {
  const b = new Uint8Array(size);
  b.set(MAGIC[kind]);
  return b;
}
export const file = (kind: keyof typeof MAGIC, name: string, type: string, size = 32) => new File([bytes(kind, size)], name, { type });
