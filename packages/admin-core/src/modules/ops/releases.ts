import { z } from 'zod';
import type { AdminModule } from '../../modules.ts';
import { auditStmt, isTestActor, json, jsonError, paging, readBody, route, runBatch } from '../../data.ts';
import type { OpsEnv } from './env.ts';
import { guard } from './util.ts';

const NewRelease = z
  .object({
    worker_code: z.enum(['admin', 'site']).default('admin'),
    version: z.string().min(1).max(100),
    git_sha: z.string().regex(/^[0-9a-f]{7,40}$/, 'lowercase hex, 7 to 40 characters'),
    notes: z.string().max(5000).default(''),
  })
  .strict();

/** GET /api/releases (newest first, ?limit&cursor) and POST /api/releases (tools/record-release). The table is append-only. */
export const releases: AdminModule = async (req, env, _ctx, actor) => {
  const url = new URL(req.url);
  const seg = route(url.pathname, 'releases');
  if (!seg) return null;
  const g = guard(req, actor, ['GET', 'POST']);
  if (g) return g;
  if (seg.length) return null;
  const db = (env as OpsEnv).DB;

  if (req.method === 'GET') {
    const { limit, cursor } = paging(url);
    const rows = (
      await db
        .prepare(`SELECT release_key, worker_code, version_text, git_sha, deployed_by, notes, deployed_at_utc FROM release${cursor !== null ? ' WHERE release_key < ?' : ''} ORDER BY release_key DESC LIMIT ?`)
        .bind(...(cursor !== null ? [cursor] : []), limit + 1)
        .all<{ release_key: number }>()
    ).results;
    const page = rows.slice(0, limit);
    return json({ ok: true, items: page, next_cursor: rows.length > limit ? String(page[page.length - 1]!.release_key) : null });
  }

  const body = await readBody(req, NewRelease);
  if (body instanceof Response) return body;
  const done = await runBatch(db, [
    db.prepare('INSERT INTO release (worker_code, version_text, git_sha, deployed_by, notes) VALUES (?, ?, ?, ?, ?)').bind(body.worker_code, body.version, body.git_sha, actor!, body.notes),
    auditStmt(db, actor!, 'release.record', 'release', null, { worker: body.worker_code, version: body.version, git_sha: body.git_sha }, isTestActor(actor)),
  ]);
  if (done instanceof Response) return done;
  const id = done[0]?.meta.last_row_id;
  const row = await db.prepare('SELECT release_key, worker_code, version_text, git_sha, deployed_by, notes, deployed_at_utc FROM release WHERE release_key = ?').bind(id).first();
  if (!row) return jsonError(500, 'release not recorded');
  return json({ ok: true, release: row }, { status: 201 });
};
