import { afterEach, beforeEach, vi } from 'vitest';
import { runChain } from '../../src/modules.ts';
import { opsModules } from '../../src/modules/ops/index.ts';
import type { OpsEnv } from '../../src/modules/ops/env.ts';
import { deps } from '../../src/modules/ops/util.ts';
import { resetJobsForTest } from '../../src/modules/ops/jobs.ts';
import { freshDb, type TestSql } from '../helpers.ts';

export const NOW = new Date('2026-11-26T12:00:00.000Z');
export const ACTOR = 'jerry@example.test';
export const ctx = {} as ExecutionContext;

export interface Rig {
  env: OpsEnv;
  sql: TestSql;
  call: (path: string, init?: RequestInit, actor?: string | null) => Promise<Response>;
}

export async function rig(extra: Partial<OpsEnv> = {}): Promise<Rig> {
  const { db, sql } = await freshDb();
  const env = { DB: db as unknown as D1Database, VERSION: '1.2.3', ADMIN_HOSTS: 'admin.example.test', ...extra } as OpsEnv;
  const call: Rig['call'] = async (path, init, actor = ACTOR) =>
    (await runChain(opsModules, new Request(`https://admin.example.test${path}`, init), env, ctx, actor)) ?? new Response('passed', { status: 404 });
  return { env, sql, call };
}

/** Fixed clock, no real network, restored after each test. */
export function useFakes(): { fetchMock: ReturnType<typeof vi.fn> } {
  const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit): Promise<Response> => new Response('{}', { status: 200 }));
  const orig = { now: deps.now, timeoutMs: deps.timeoutMs };
  beforeEach(() => {
    deps.now = () => NOW;
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    resetJobsForTest();
  });
  afterEach(() => {
    deps.now = orig.now;
    deps.timeoutMs = orig.timeoutMs;
    vi.unstubAllGlobals();
  });
  return { fetchMock };
}

export const jsonOf = async (r: Response): Promise<Record<string, any>> => (await r.json()) as Record<string, any>;
