// Test harness for the content modules: a fresh in-memory database with the real migrations and the demo site seed
// (main: en + es, talent: en), a controllable clock, and a `call` that runs the module chain as a given actor.
import { runChain } from '../../src/modules.ts';
import { createContentModules, type ContentDeps } from '../../src/modules/content/index.ts';
import type { ContentEnv } from '../../src/modules/content/env.ts';

export interface Sql {
  prepare(q: string): { get(...a: unknown[]): unknown; run(...a: unknown[]): { lastInsertRowid: number | bigint; changes: number | bigint }; all(...a: unknown[]): unknown[] };
}

export const JERRY = 'jerry@example.test';
export const CLAUDE = 'assistant:claude';
export const T0 = new Date('2026-11-26T12:00:00.000Z');

export interface Api {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export async function setup(deps: ContentDeps = {}) {
  const root = new URL('../../../../database/test/', (import.meta as unknown as { url: string }).url).pathname;
  const helpers = (await import(/* @vite-ignore */ `${root}helpers.ts`)) as { fresh: () => { db: unknown; sql: Sql } };
  const t = helpers.fresh();
  const clock = { now: new Date(T0) };
  const env = { DB: t.db, DEMO: '0' } as unknown as ContentEnv;
  const chain = createContentModules({ now: () => new Date(clock.now), ...deps });
  const ctx = {} as ExecutionContext;
  const sql = t.sql;

  async function call(method: string, path: string, body?: unknown, actor: string = JERRY): Promise<Api> {
    const init: RequestInit = { method, headers: { 'content-type': 'application/json' } };
    if (body !== undefined) init.body = JSON.stringify(body);
    const res = await runChain(chain, new Request(`https://admin.example.test${path}`, init), env, ctx, actor);
    if (!res) return { status: 404, body: { ok: false, error: 'unrouted' } };
    return { status: res.status, body: await res.json() };
  }
  const q = <T = Record<string, unknown>>(query: string, ...args: unknown[]): T[] => sql.prepare(query).all(...args) as T[];
  const one = <T = Record<string, unknown>>(query: string, ...args: unknown[]): T => sql.prepare(query).get(...args) as T;
  const count = (table: string, where = '1=1', ...args: unknown[]): number => one<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE ${where}`, ...args).n;

  /** Create a draft item through the API; returns the item JSON. */
  /** Create a draft item through the API; an `entry` goes into the main site's blog unless `extra.collection` says otherwise. */
  async function create(kind: string, title: string, extra: Record<string, unknown> = {}, actor: string = JERRY) {
    const col = kind === 'entry' && !('collection' in extra) ? { collection: 'blog' } : {};
    const r = await call('POST', '/api/content', { site: 'main', locale: 'en', kind, title, ...col, ...extra }, actor);
    if (r.status !== 201) throw new Error(`create ${kind} ${title}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.item as Item;
  }
  async function publish(it: { uuid: string; row_version: number }, extra: Record<string, unknown> = {}) {
    return call('POST', `/api/content/${it.uuid}/publish`, { row_version: it.row_version, ...extra });
  }
  async function get(uuid: string) {
    return (await call('GET', `/api/content/${uuid}`)).body.item as Item;
  }
  /** A minimal image row so media references validate. */
  function addMedia(): string {
    const uuid = `${'0'.repeat(8)}-0000-7000-8000-${String(Math.floor(Math.random() * 1e12)).padStart(12, '0')}`;
    sql.prepare("INSERT INTO media (media_uuid, mime_type, size_bytes, width_px, height_px) VALUES (?, 'image/jpeg', 100, 10, 10)").run(uuid);
    return uuid;
  }
  const advance = (ms: number) => {
    clock.now = new Date(clock.now.getTime() + ms);
  };
  return { call, q, one, count, create, publish, get, addMedia, sql, env, clock, advance };
}

export interface Item {
  uuid: string;
  site: string;
  locale: string;
  kind: string;
  collection: string | null;
  manual_position: number | null;
  translation_uuid: string;
  parent_uuid: string | null;
  path: string;
  status: string;
  published_at: string | null;
  assistant_touched: boolean;
  has_pending_draft: boolean;
  row_version: number;
  data: { title: string; slug: string; summary: string; fields: Record<string, unknown>; blocks: any[]; tag_uuids: string[]; author_uuids: string[]; [k: string]: unknown }; // eslint-disable-line @typescript-eslint/no-explicit-any
  live: Item['data'];
  checks: { code: string; level: string }[];
}

export const rich = (html: string) => ({ type: 'rich_text', html });
export const body = (text: string) => [rich(`<p>${text}</p>`)];
