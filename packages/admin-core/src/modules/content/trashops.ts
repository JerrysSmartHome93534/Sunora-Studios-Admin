// Statements for trash and restore, shared by the trash routes and the bulk action.

import { updateRow } from '../../data.ts';
import { searchStmts, type ItemRow } from './model.ts';
import { itemPurgeTags } from './purge.ts';
import { audit, nowIso, purgeStmt, type Ctx } from './util.ts';

/** Soft delete. A published item goes offline as 'unpublished' (restoring never silently republishes). */
export async function trashStmts(c: Ctx, row: ItemRow, expectedVersion: number): Promise<D1PreparedStatement[]> {
  const wasLive = row.status_code === 'published';
  const set: Record<string, unknown> = { deleted_at_utc: nowIso(c), publish_at_utc: null, unpublish_at_utc: null };
  if (wasLive) set.status_code = 'unpublished';
  const stmts = [updateRow(c.db, 'content_item', 'content_item_uuid', row.content_item_uuid, expectedVersion, set, c.actor), ...searchStmts(c.db, row.content_item_uuid, row.site_code, row.locale_code, null)];
  if (wasLive) stmts.push(purgeStmt(c, row.site_key, await itemPurgeTags(c.db, row, { structural: true })));
  stmts.push(audit(c, 'content.trash', 'content_item', row.content_item_uuid, { was_live: wasLive }));
  return stmts;
}

export function restoreStmts(c: Ctx, row: ItemRow, expectedVersion: number): D1PreparedStatement[] {
  return [updateRow(c.db, 'content_item', 'content_item_uuid', row.content_item_uuid, expectedVersion, { deleted_at_utc: null }, c.actor), audit(c, 'content.restore', 'content_item', row.content_item_uuid, {})];
}
