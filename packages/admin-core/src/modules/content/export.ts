// Export (EDITING.md "Export"): everything to JSON, also the import format. Per-item Markdown is NOT produced here:
// `turndown` needs a DOM, which Workers do not have, so Markdown export is done in the browser (the editor has one).

import { json, jsonError, mod, requireSite, type ContentDeps, type Ctx, type SiteRow } from './util.ts';
import { collectionInfo, listCollections, parseJson } from './model.ts';

export const EXPORT_FORMAT = 'tpl-admin-export';
export const EXPORT_VERSION = 1;
export const EXPORT_MAX_ITEMS = 5000;

const all = async <T>(c: Ctx, sql: string, ...args: unknown[]): Promise<T[]> => (await c.db.prepare(sql).bind(...args).all<T>()).results;

async function exportSite(c: Ctx, site: SiteRow, includeTrash: boolean) {
  const k = site.site_key;
  const items = await all<Record<string, unknown>>(
    c,
    `SELECT i.content_item_key, i.content_item_uuid AS uuid, i.translation_uuid, i.locale_code AS locale, i.content_kind_code AS kind, col.collection_code AS collection, i.manual_position, p.content_item_uuid AS parent_uuid, i.sort_order, i.slug, i.path, i.title, i.summary,
       i.fields_json, i.blocks_json, i.draft_json, i.seo_title, i.seo_description, i.canonical_url, i.share_media_uuid, i.is_noindex, i.is_featured, i.status_code AS status, i.published_at_utc AS published_at, i.first_published_at_utc AS first_published_at,
       i.publish_at_utc AS publish_at, i.unpublish_at_utc AS unpublish_at, i.deleted_at_utc AS deleted_at, i.created_at_utc AS created_at, i.modified_at_utc AS modified_at
     FROM content_item i LEFT JOIN content_item p ON p.content_item_key = i.parent_content_item_key LEFT JOIN collection col ON col.collection_key = i.collection_key
     WHERE i.site_key = ? ${includeTrash ? '' : 'AND i.deleted_at_utc IS NULL'} ORDER BY i.content_item_key LIMIT ?`,
    k,
    EXPORT_MAX_ITEMS + 1,
  );
  const truncated = items.length > EXPORT_MAX_ITEMS;
  if (truncated) items.pop();
  const tagLinks = await all<{ item: number; uuid: string }>(c, 'SELECT ct.content_item_key AS item, t.tag_uuid AS uuid FROM content_tag ct JOIN tag t ON t.tag_key = ct.tag_key WHERE t.site_key = ? AND t.deleted_at_utc IS NULL', k);
  const authorLinks = await all<{ item: number; uuid: string }>(c, 'SELECT ca.content_item_key AS item, a.author_uuid AS uuid FROM content_author ca JOIN author a ON a.author_key = ca.author_key WHERE a.site_key = ? AND a.deleted_at_utc IS NULL ORDER BY ca.sort_order', k);
  const by = (rows: { item: number; uuid: string }[], key: number) => rows.filter((r) => r.item === key).map((r) => r.uuid);

  const menus = await all<{ menu_key: number; menu_uuid: string; locale_code: string; menu_code: string; display: string }>(c, 'SELECT menu_key, menu_uuid, locale_code, menu_code, display FROM menu WHERE site_key = ? AND deleted_at_utc IS NULL ORDER BY locale_code, menu_code', k);
  const menuItems = await all<Record<string, unknown>>(
    c,
    `SELECT mi.menu_key, mi.menu_item_uuid AS uuid, p.menu_item_uuid AS parent_uuid, mi.sort_order, mi.label, mi.content_item_uuid AS content_uuid, mi.external_url, mi.is_new_tab
     FROM menu_item mi JOIN menu m ON m.menu_key = mi.menu_key LEFT JOIN menu_item p ON p.menu_item_key = mi.parent_menu_item_key
     WHERE m.site_key = ? AND mi.deleted_at_utc IS NULL AND m.deleted_at_utc IS NULL ORDER BY mi.sort_order`,
    k,
  );
  const settings = await all<{ setting_code: string; value_json: string }>(c, 'SELECT setting_code, value_json FROM site_setting WHERE site_key = ? ORDER BY setting_code', k);
  return {
    site_code: site.site_code,
    host_primary: site.host_primary,
    truncated,
    settings: Object.fromEntries(settings.map((s) => [s.setting_code, parseJson(s.value_json, null)])),
    items: items.map(({ content_item_key, fields_json, blocks_json, draft_json, ...r }) => ({
      ...r,
      fields: parseJson(fields_json as string, {}),
      blocks: parseJson(blocks_json as string, []),
      draft: parseJson(draft_json as string | null, null),
      is_noindex: r.is_noindex === 1,
      is_featured: r.is_featured === 1,
      tag_uuids: by(tagLinks, content_item_key as number),
      author_uuids: by(authorLinks, content_item_key as number),
    })),
    collections: (await listCollections(c.db, k)).map(collectionInfo),
    tags: await all(c, 'SELECT t.tag_uuid AS uuid, col.collection_code AS collection, t.locale_code AS locale, t.slug, t.display, t.description FROM tag t LEFT JOIN collection col ON col.collection_key = t.collection_key WHERE t.site_key = ? AND t.deleted_at_utc IS NULL ORDER BY col.collection_code, t.slug', k),
    authors: (await all<Record<string, unknown>>(c, 'SELECT author_uuid AS uuid, slug, display_name, bio_json, avatar_media_uuid, links_json FROM author WHERE site_key = ? AND deleted_at_utc IS NULL ORDER BY slug', k)).map(({ bio_json, links_json, ...a }) => ({ ...a, bio: parseJson(bio_json as string, {}), links: parseJson(links_json as string, []) })),
    menus: menus.map((m) => ({ uuid: m.menu_uuid, locale: m.locale_code, menu_code: m.menu_code, display: m.display, items: menuItems.filter((i) => i.menu_key === m.menu_key).map(({ menu_key: _m, ...i }) => ({ ...i, is_new_tab: i.is_new_tab === 1 })) })),
    snippets: (await all<Record<string, unknown>>(c, 'SELECT snippet_uuid AS uuid, translation_uuid, locale_code AS locale, display, blocks_json FROM snippet WHERE site_key = ? AND deleted_at_utc IS NULL ORDER BY display', k)).map(({ blocks_json, ...s }) => ({ ...s, blocks: parseJson(blocks_json as string, []) })),
    redirects: await all(c, 'SELECT from_path, to_path_or_url AS "to", http_status, source_code AS source FROM site_redirect WHERE site_key = ? AND deleted_at_utc IS NULL ORDER BY from_path', k),
  };
}

export function exportModule(deps: ContentDeps = {}) {
  return mod(
    'export',
    async (c, segs) => {
      if (segs.length || c.req.method !== 'GET') return null;
      const code = c.url.searchParams.get('site');
      const sites: SiteRow[] = [];
      if (code) {
        const s = await requireSite(c, code);
        if (s instanceof Response) return s;
        sites.push(s);
      } else sites.push(...(await all<SiteRow>(c, 'SELECT site_key, site_code, host_primary FROM site_catalog ORDER BY sort_order, site_code')));
      if (!sites.length) return jsonError(404, 'unknown_site');
      const includeTrash = c.url.searchParams.get('trash') === '1';
      const body = { format: EXPORT_FORMAT, version: EXPORT_VERSION, exported_at: c.now().toISOString(), exported_by: c.actor, markdown: 'client_side', sites: await Promise.all(sites.map((s) => exportSite(c, s, includeTrash))) };
      return json(body, { headers: { 'content-disposition': `attachment; filename="export-${code ?? 'all'}-${body.exported_at.slice(0, 10)}.json"` } });
    },
    deps,
  );
}
