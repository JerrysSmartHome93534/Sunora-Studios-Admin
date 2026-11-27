import { z } from 'zod';
import { uuidv7 } from '@tpl/core/ids';
import { prefsSchema, readPrefs } from '@tpl/core/appearance';
import type { AdminModule } from '../../modules.ts';
import { json, readBody, route, runBatch, updateRow } from '../../data.ts';
import type { OpsEnv } from './env.ts';
import { guard } from './util.ts';

const putSchema = z.strictObject({ prefs: prefsSchema, row_version: z.number().int().positive().nullable() });

/**
 * GET /api/me/preferences: the signed-in person's View-panel choices (defaults when none are saved yet).
 * PUT: { prefs, row_version } — row_version null creates the row; otherwise the usual stale-version 409.
 * Only the person's own row is ever read or written; nothing here is audited (it changes no shared data).
 */
export const preferences: AdminModule = async (req, env, _ctx, actor) => {
  const seg = route(new URL(req.url).pathname, 'me');
  if (!seg || seg.length !== 1 || seg[0] !== 'preferences') return null;
  const g = guard(req, actor, ['GET', 'PUT']);
  if (g) return g;
  const db = (env as OpsEnv).DB;
  const read = () => db.prepare('SELECT user_preference_uuid, prefs_json, row_version FROM user_preference WHERE actor_text = ?').bind(actor!).first<{ user_preference_uuid: string; prefs_json: string; row_version: number }>();
  if (req.method === 'GET') {
    const row = await read();
    return json({ ok: true, prefs: readPrefs(row ? JSON.parse(row.prefs_json) : {}), row_version: row?.row_version ?? null });
  }
  const body = await readBody(req, putSchema);
  if (body instanceof Response) return body;
  const prefsJson = JSON.stringify(body.prefs);
  let stmt;
  if (body.row_version === null) {
    stmt = db.prepare('INSERT INTO user_preference (user_preference_uuid, actor_text, prefs_json, modified_by) VALUES (?, ?, ?, ?)').bind(uuidv7(), actor!, prefsJson, actor!);
  } else {
    const row = await read();
    if (!row) return json({ ok: false, error: 'not_found' }, { status: 404 });
    stmt = updateRow(db, 'user_preference', 'user_preference_uuid', row.user_preference_uuid, body.row_version, { prefs_json: prefsJson }, actor!);
  }
  const r = await runBatch(db, [stmt]);
  if (r instanceof Response) return r;
  const saved = await read();
  return json({ ok: true, prefs: readPrefs(JSON.parse(saved!.prefs_json)), row_version: saved!.row_version });
};
