// Publish, unpublish, schedule and the scheduled run. Publish is ONE batch: live columns, revision (the content_item
// trigger writes the log row), links, where-used rows, search row, purge job and audit. A stale version aborts all of it.

import { z } from 'zod';
import { readBody, updateRow } from '../../data.ts';
import { itemChecks } from './checks.ts';
import type { ContentEnv } from './env.ts';
import { itemView, parentPath, repathStmts } from './items.ts';
import {
  buildPath,
  checkRefs,
  effectiveData,
  extraOf,
  isUuid,
  scopeOf,
  ITEM_SELECT,
  itemLinks,
  linkStmts,
  loadItem,
  localePrefix,
  pathTaken,
  searchStmts,
  siteLocales,
  usageStmts,
  type ItemRow,
} from './model.ts';
import { itemPurgeTags } from './purge.ts';
import { audit, batch, humanOnly, json, jsonError, mod, nowIso, ok, purgeStmt, type ContentDeps, type Ctx } from './util.ts';

const versionBody = z.strictObject({ row_version: z.number().int().min(1), acknowledged_diff: z.boolean().optional() });
const scheduleBody = z.strictObject({
  row_version: z.number().int().min(1),
  publish_at: z.iso.datetime().nullable().optional(),
  unpublish_at: z.iso.datetime().nullable().optional(),
  acknowledged_diff: z.boolean().optional(),
});

/** Make the effective data live. Returns an error Response, or null when the item is now published. */
export async function publishItem(c: Ctx, row: ItemRow, expectedVersion: number, acknowledgedDiff: boolean): Promise<Response | null> {
  if (row.deleted_at_utc !== null) return jsonError(409, 'in_trash');
  if (row.row_version !== expectedVersion) return jsonError(409, 'stale_row_version');
  if (row.status_code === 'published' && row.draft_json === null) return jsonError(409, 'nothing_to_publish');
  // Claude's drafts need a human to see the diff first (MCP.md guards).
  if (row.assistant_touched === 1 && !acknowledgedDiff) return jsonError(409, 'diff_required');

  const links = await itemLinks(c.db, row.content_item_key);
  const d = effectiveData(row, links);
  const checks = await itemChecks(c.db, row, d);
  if (checks.some((k) => k.level === 'error')) return json({ ok: false, error: 'not_ready', checks }, { status: 422 });
  const refIssues = await checkRefs(c.db, scopeOf(row), row.content_kind_code, d);
  if (refIssues.length) return json({ ok: false, error: 'invalid', issues: refIssues }, { status: 422 });

  const kind = row.content_kind_code;
  const locales = await siteLocales(c.db, row.site_key);
  const newPath = buildPath(kind, localePrefix(locales, row.locale_code), await parentPath(c.db, row.parent_content_item_key), d.slug, row.collection_prefix);
  if (newPath !== row.path && (await pathTaken(c.db, row.site_key, newPath, row.content_item_key))) return jsonError(409, 'path_taken');

  const stmts: D1PreparedStatement[] = [
    updateRow(
      c.db,
      'content_item',
      'content_item_uuid',
      row.content_item_uuid,
      expectedVersion,
      {
        title: d.title,
        slug: d.slug,
        path: newPath,
        summary: d.summary,
        fields_json: d.fields,
        blocks_json: d.blocks,
        seo_title: d.seo_title,
        seo_description: d.seo_description,
        canonical_url: d.canonical_url,
        share_media_uuid: d.share_media_uuid,
        is_noindex: d.is_noindex,
        is_featured: d.is_featured,
        status_code: 'published',
        published_at_utc: nowIso(c),
        first_published_at_utc: row.first_published_at_utc ?? row.published_at_utc ?? nowIso(c),
        publish_at_utc: null,
        draft_json: null,
        assistant_touched: false,
      },
      c.actor,
    ),
    ...(await repathStmts(c, row, newPath)),
    ...linkStmts(c.db, row.content_item_uuid, d),
    ...usageStmts(c.db, row.content_item_uuid, kind, [d], extraOf(row)),
    ...searchStmts(c.db, row.content_item_uuid, row.site_code, row.locale_code, d.is_noindex ? null : d),
  ];
  const structural = row.status_code !== 'published' || newPath !== row.path;
  stmts.push(purgeStmt(c, row.site_key, await itemPurgeTags(c.db, row, { structural })));
  stmts.push(audit(c, 'content.publish', 'content_item', row.content_item_uuid, { path: newPath, from_path: row.path, was: row.status_code, scheduled: c.actor === 'system:schedule' }));
  const res = await batch(c.db, stmts);
  return res instanceof Response ? res : null;
}

export async function unpublishItem(c: Ctx, row: ItemRow, expectedVersion: number): Promise<Response | null> {
  if (row.deleted_at_utc !== null) return jsonError(409, 'in_trash');
  if (row.row_version !== expectedVersion) return jsonError(409, 'stale_row_version');
  if (row.status_code !== 'published') return jsonError(409, 'not_published');
  const stmts = [
    updateRow(c.db, 'content_item', 'content_item_uuid', row.content_item_uuid, expectedVersion, { status_code: 'unpublished', unpublish_at_utc: null, publish_at_utc: null }, c.actor),
    ...searchStmts(c.db, row.content_item_uuid, row.site_code, row.locale_code, null),
    purgeStmt(c, row.site_key, await itemPurgeTags(c.db, row, { structural: true })),
    audit(c, 'content.unpublish', 'content_item', row.content_item_uuid, { path: row.path, scheduled: c.actor === 'system:schedule' }),
  ];
  const res = await batch(c.db, stmts);
  return res instanceof Response ? res : null;
}

export function publishModule(deps: ContentDeps = {}) {
  return mod(
    'content',
    async (c, segs) => {
      const [uuid, action] = segs;
      if (segs.length !== 2 || c.req.method !== 'POST' || !isUuid(uuid) || !['publish', 'unpublish', 'schedule'].includes(action!)) return null;
      const denied = humanOnly(c);
      if (denied) return denied;
      const row = await loadItem(c.db, uuid);
      if (!row) return jsonError(404, 'not found');

      if (action === 'schedule') return schedule(c, row);
      const body = await readBody(c.req, versionBody);
      if (body instanceof Response) return body;
      const err = action === 'publish' ? await publishItem(c, row, body.row_version, body.acknowledged_diff === true) : await unpublishItem(c, row, body.row_version);
      if (err) return err;
      return ok({ item: await itemView(c, (await loadItem(c.db, uuid))!) });
    },
    deps,
  );
}

async function schedule(c: Ctx, row: ItemRow): Promise<Response> {
  const body = await readBody(c.req, scheduleBody);
  if (body instanceof Response) return body;
  if (row.deleted_at_utc !== null) return jsonError(409, 'in_trash');
  if (row.row_version !== body.row_version) return jsonError(409, 'stale_row_version');
  const now = nowIso(c);
  const pub = body.publish_at === undefined ? row.publish_at_utc : body.publish_at === null ? null : new Date(body.publish_at).toISOString();
  const unpub = body.unpublish_at === undefined ? row.unpublish_at_utc : body.unpublish_at === null ? null : new Date(body.unpublish_at).toISOString();
  if (body.publish_at && pub! <= now) return jsonError(422, 'schedule_in_past');
  if (body.unpublish_at && unpub! <= now) return jsonError(422, 'schedule_in_past');
  if (pub && unpub && unpub <= pub) return jsonError(422, 'unpublish_before_publish');
  if (body.publish_at && row.status_code === 'published' && row.draft_json === null) return jsonError(409, 'nothing_to_publish');
  // Scheduling a publish is authorising it: Claude's drafts need the diff seen first.
  if (body.publish_at && row.assistant_touched === 1 && body.acknowledged_diff !== true) return jsonError(409, 'diff_required');
  const set: Record<string, unknown> = {};
  if (body.publish_at !== undefined) set.publish_at_utc = pub;
  if (body.unpublish_at !== undefined) set.unpublish_at_utc = unpub;
  if (!Object.keys(set).length) return ok({ changed: false, item: await itemView(c, row) });
  const res = await batch(c.db, [updateRow(c.db, 'content_item', 'content_item_uuid', row.content_item_uuid, body.row_version, set, c.actor), audit(c, 'content.schedule', 'content_item', row.content_item_uuid, { publish_at: pub, unpublish_at: unpub })]);
  if (res instanceof Response) return res;
  return ok({ changed: true, item: await itemView(c, (await loadItem(c.db, row.content_item_uuid))!) });
}

export interface ScheduledResult {
  published: string[];
  unpublished: string[];
  cleared: string[];
  skipped: { uuid: string; reason: string }[];
}

const MAX_DUE = 50;

/**
 * Cron entry: publish items whose publish_at has passed and unpublish items whose unpublish_at has passed.
 * Runs as `system:schedule`. A Claude-touched draft is never published unattended (the editor must view the diff).
 * An item whose window has fully passed (both due) is just cleared. Failures are reported and retried on the next run.
 */
export async function runScheduled(env: ContentEnv, now: Date = new Date()): Promise<ScheduledResult> {
  const c: Ctx = { req: new Request('https://scheduled.invalid/'), url: new URL('https://scheduled.invalid/'), env, db: env.DB, actor: 'system:schedule', now: () => now, deps: {} };
  const t = now.toISOString();
  const due = (
    await c.db
      .prepare(`${ITEM_SELECT} WHERE i.deleted_at_utc IS NULL AND ((i.publish_at_utc IS NOT NULL AND i.publish_at_utc <= ?) OR (i.unpublish_at_utc IS NOT NULL AND i.unpublish_at_utc <= ?)) ORDER BY i.content_item_key LIMIT ?`)
      .bind(t, t, MAX_DUE)
      .all<ItemRow>()
  ).results;
  const out: ScheduledResult = { published: [], unpublished: [], cleared: [], skipped: [] };
  for (const row of due) {
    const pubDue = row.publish_at_utc !== null && row.publish_at_utc <= t;
    const unpubDue = row.unpublish_at_utc !== null && row.unpublish_at_utc <= t;
    const fail = async (e: Response) => out.skipped.push({ uuid: row.content_item_uuid, reason: ((await e.json().catch(() => ({}))) as { error?: string }).error ?? `http_${e.status}` });
    if (pubDue && unpubDue) {
      const res = await batch(c.db, [updateRow(c.db, 'content_item', 'content_item_uuid', row.content_item_uuid, row.row_version, { publish_at_utc: null, unpublish_at_utc: null }, c.actor), audit(c, 'content.schedule_cleared', 'content_item', row.content_item_uuid, { reason: 'window_passed' })]);
      if (res instanceof Response) await fail(res);
      else out.cleared.push(row.content_item_uuid);
    } else if (pubDue) {
      if (row.assistant_touched === 1) {
        out.skipped.push({ uuid: row.content_item_uuid, reason: 'diff_required' });
        continue;
      }
      const err = await publishItem(c, row, row.row_version, false);
      if (err) await fail(err);
      else out.published.push(row.content_item_uuid);
    } else if (unpubDue) {
      if (row.status_code === 'published') {
        const err = await unpublishItem(c, row, row.row_version);
        if (err) await fail(err);
        else out.unpublished.push(row.content_item_uuid);
      } else {
        const res = await batch(c.db, [updateRow(c.db, 'content_item', 'content_item_uuid', row.content_item_uuid, row.row_version, { unpublish_at_utc: null }, c.actor)]);
        if (res instanceof Response) await fail(res);
        else out.cleared.push(row.content_item_uuid);
      }
    }
  }
  return out;
}

