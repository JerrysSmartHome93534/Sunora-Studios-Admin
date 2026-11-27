// Pre-publish checks (EDITING.md "Pre-publish checks"): errors block Publish, warnings are shown. axe-core runs in the preview, not here.

import { walkBlocks } from '@tpl/core/blocks';
import { missingRequired } from '@tpl/core/kinds';
import { seoChecks, type Check } from '@tpl/core/seo';
import { extraOf, parseJson, type ItemData, type ItemRow } from './model.ts';

export async function itemChecks(db: D1Database, row: Pick<ItemRow, 'content_kind_code' | 'locale_code' | 'collection_fields_json'>, d: ItemData): Promise<Check[]> {
  const out: Check[] = [];
  for (const code of missingRequired(row.content_kind_code, d.fields, extraOf(row))) out.push({ code: 'field_required', level: 'error', field: `fields.${code}` });
  out.push(...seoChecks({ title: d.title, summary: d.summary, seo_title: d.seo_title, seo_description: d.seo_description, canonical_url: d.canonical_url, is_noindex: d.is_noindex }));
  const noAlt = new Set<string>();
  walkBlocks(d.blocks, (b) => {
    if (b.type === 'image' && !b.alt) noAlt.add(b.media_uuid);
    if (b.type === 'button' && !b.url) out.push({ code: 'link_empty', level: 'warning', field: 'blocks' });
  });
  for (const uuid of noAlt) {
    const m = await db.prepare('SELECT alt_json FROM media WHERE media_uuid = ?').bind(uuid).first<{ alt_json: string }>();
    const alt = parseJson<Record<string, string>>(m?.alt_json ?? '{}', {})[row.locale_code];
    if (!alt) out.push({ code: 'image_alt_missing', level: 'warning', field: uuid });
  }
  return out;
}
