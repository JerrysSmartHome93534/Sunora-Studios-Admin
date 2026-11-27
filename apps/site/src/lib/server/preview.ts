// GET /preview/<token>: shows the item's DRAFT (pending draft_json, or the in-place draft of a never-published item).
// Token check = hash compare + expiry + revocation (auth/preview.ts). Never cached, never indexed.
import { verifyPreviewToken } from '@tpl/admin-core/auth/preview';
import { ITEM_SQL, type ItemRow } from './content.ts';
import type { SiteInfo } from './site.ts';

/** The item a valid token opens, when it belongs to this host's site and is not in the trash. */
export async function previewItem(db: D1Database, site: Pick<SiteInfo, 'site_key'>, token: string, now: Date = new Date()): Promise<ItemRow | null> {
  const check = await verifyPreviewToken(db, token, now);
  if (!check.ok) return null;
  const row = await db.prepare(`${ITEM_SQL} WHERE i.content_item_key = ? AND i.deleted_at_utc IS NULL`).bind(check.contentItemKey).first<ItemRow>();
  return row && row.site_key === site.site_key ? row : null;
}
