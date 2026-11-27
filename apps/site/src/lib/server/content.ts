// Reads from D1: published content and everything a rendered page needs around it. Reads only the LIVE columns of
// published items; a draft is read only by preview.ts. Rich text is sanitized again here (parseBlocks does it).

import { blockCollections, blockMedia, blockSchema, blockSnippets, parseBlocks, walkBlocks, type Block } from '@tpl/core/blocks';
import type { CollectionField, ListEntry, ListStyle } from '@tpl/core/collections';
import type { ThemeForm } from '@tpl/theme';
import type { SiteInfo } from './site.ts';

export interface ItemRow {
  content_item_key: number;
  content_item_uuid: string;
  site_key: number;
  locale_code: string;
  translation_uuid: string;
  content_kind_code: string;
  collection_key: number | null;
  collection_code: string | null;
  slug: string;
  path: string;
  title: string;
  summary: string;
  fields_json: string;
  blocks_json: string;
  draft_json: string | null;
  seo_title: string;
  seo_description: string;
  canonical_url: string | null;
  share_media_uuid: string | null;
  is_noindex: number;
  status_code: string;
  published_at_utc: string | null;
  first_published_at_utc: string | null;
  deleted_at_utc: string | null;
}

export const ITEM_SQL = 'SELECT i.*, c.collection_code FROM content_item i LEFT JOIN collection c ON c.collection_key = i.collection_key';

/** What a page renders from an item: live columns, or live columns overlaid with a pending draft (preview only). */
export interface ItemData {
  title: string;
  summary: string;
  fields: Record<string, unknown>;
  blocks: Block[];
  seo_title: string;
  seo_description: string;
  canonical_url: string | null;
  share_media_uuid: string | null;
  is_noindex: boolean;
}

const json = <T>(text: string | null | undefined, fallback: T): T => {
  if (text === null || text === undefined) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
};

/** Validate and clean a body. A block that fails its schema is dropped, never rendered raw. */
export function cleanBlocks(input: unknown): Block[] {
  const all = parseBlocks(input);
  if (all.ok) return all.blocks;
  if (!Array.isArray(input)) return [];
  return input.flatMap((b) => {
    const r = blockSchema.safeParse(b);
    return r.success ? [r.data] : [];
  });
}

export function liveData(row: ItemRow): ItemData {
  return {
    title: row.title,
    summary: row.summary,
    fields: json<Record<string, unknown>>(row.fields_json, {}),
    blocks: cleanBlocks(json<unknown>(row.blocks_json, [])),
    seo_title: row.seo_title,
    seo_description: row.seo_description,
    canonical_url: row.canonical_url,
    share_media_uuid: row.share_media_uuid,
    is_noindex: row.is_noindex === 1,
  };
}

/** Live data with the item's pending draft laid over it (preview links only). */
export function draftData(row: ItemRow): ItemData {
  const live = liveData(row);
  if (row.draft_json === null) return live;
  const d = json<Partial<Record<string, unknown>>>(row.draft_json, {});
  return {
    title: typeof d.title === 'string' ? d.title : live.title,
    summary: typeof d.summary === 'string' ? d.summary : live.summary,
    fields: d.fields && typeof d.fields === 'object' ? (d.fields as Record<string, unknown>) : live.fields,
    blocks: Array.isArray(d.blocks) ? cleanBlocks(d.blocks) : live.blocks,
    seo_title: typeof d.seo_title === 'string' ? d.seo_title : live.seo_title,
    seo_description: typeof d.seo_description === 'string' ? d.seo_description : live.seo_description,
    canonical_url: typeof d.canonical_url === 'string' || d.canonical_url === null ? (d.canonical_url as string | null) : live.canonical_url,
    share_media_uuid: typeof d.share_media_uuid === 'string' || d.share_media_uuid === null ? (d.share_media_uuid as string | null) : live.share_media_uuid,
    is_noindex: typeof d.is_noindex === 'boolean' ? d.is_noindex : live.is_noindex,
  };
}

/** The published, live item at a site path (null for drafts, unpublished, trashed or unknown). */
export const publishedItemAt = (db: D1Database, siteKey: number, path: string) =>
  db.prepare(`${ITEM_SQL} WHERE i.site_key = ? AND i.path = ? AND i.status_code = 'published' AND i.deleted_at_utc IS NULL`).bind(siteKey, path).first<ItemRow>();

// ---------------------------------------------------------------------------------------------------------------
// Site-wide pieces: settings, collections, menus

export interface Settings {
  site_name: string;
  seo_title_pattern: string;
  seo_description: string;
  share_media_uuid: string | null;
  social_links: { network: string; url: string }[];
  code_injection_script_origins: string[];
  header_scripts: string[];
  footer_scripts: string[];
}

export const settingsStmt = (db: D1Database, siteKey: number) => db.prepare('SELECT setting_code, value_json FROM site_setting WHERE site_key = ?').bind(siteKey);

export function parseSettings(rows: { setting_code: string; value_json: string }[]): Settings {
  const m = new Map(rows.map((r) => [r.setting_code, r.value_json]));
  const str = (k: string, d: string) => json<unknown>(m.get(k), d) as string;
  const arr = <T>(k: string): T[] => {
    const v = json<unknown>(m.get(k), []);
    return Array.isArray(v) ? (v as T[]) : [];
  };
  const share = json<unknown>(m.get('share_media_uuid'), null);
  return {
    site_name: typeof str('site_name', '') === 'string' ? str('site_name', '') : '',
    seo_title_pattern: typeof str('seo_title_pattern', '%s') === 'string' ? str('seo_title_pattern', '%s') : '%s',
    seo_description: typeof str('seo_description', '') === 'string' ? str('seo_description', '') : '',
    share_media_uuid: typeof share === 'string' ? share : null,
    social_links: arr<{ network: string; url: string }>('social_links').filter((s) => s && typeof s.url === 'string' && /^https:\/\//.test(s.url) && typeof s.network === 'string'),
    code_injection_script_origins: arr<string>('code_injection_script_origins').filter((s) => typeof s === 'string'),
    header_scripts: arr<string>('header_scripts').filter((s) => typeof s === 'string'),
    footer_scripts: arr<string>('footer_scripts').filter((s) => typeof s === 'string'),
  };
}

export interface CollectionRow {
  collection_key: number;
  collection_code: string;
  label: string;
  path_prefix: string;
  list_style: ListStyle;
  show_dates: number;
  has_feed: number;
  page_size: number;
  fields_json: string;
}

export const collectionsStmt = (db: D1Database, siteKey: number) =>
  db.prepare('SELECT collection_key, collection_code, label, path_prefix, list_style, show_dates, has_feed, page_size, fields_json FROM collection WHERE site_key = ? AND deleted_at_utc IS NULL ORDER BY sort_order, collection_code').bind(siteKey);

export const collectionFields = (c: Pick<CollectionRow, 'fields_json'>): CollectionField[] => json<CollectionField[]>(c.fields_json, []);

export interface MenuEntry {
  label: string;
  href: string;
  new_tab: boolean;
  children: MenuEntry[];
}

/** header + footer menus of a site and locale. Items pointing at an unpublished item are dropped. */
export const menuStmt = (db: D1Database, siteKey: number, locale: string) =>
  db
    .prepare(
      `SELECT m.menu_code, mi.menu_item_key, mi.parent_menu_item_key, mi.label, mi.external_url, mi.is_new_tab, ci.path AS item_path, ci.title AS item_title
         FROM menu m JOIN menu_item mi ON mi.menu_key = m.menu_key AND mi.deleted_at_utc IS NULL
         LEFT JOIN content_item ci ON ci.content_item_uuid = mi.content_item_uuid AND ci.status_code = 'published' AND ci.deleted_at_utc IS NULL
        WHERE m.site_key = ? AND m.locale_code = ? AND m.deleted_at_utc IS NULL AND m.menu_code IN ('header', 'footer')
        ORDER BY mi.sort_order, mi.menu_item_key`,
    )
    .bind(siteKey, locale);

export function buildMenus(rows: Record<string, unknown>[]): { header: MenuEntry[]; footer: MenuEntry[] } {
  const out: { header: MenuEntry[]; footer: MenuEntry[] } = { header: [], footer: [] };
  for (const code of ['header', 'footer'] as const) {
    const mine = rows.filter((r) => r.menu_code === code);
    const nodes = new Map<number, MenuEntry>();
    const kept: Record<string, unknown>[] = [];
    for (const r of mine) {
      const href = typeof r.item_path === 'string' ? r.item_path : typeof r.external_url === 'string' && /^https:\/\//.test(r.external_url) ? r.external_url : '';
      if (!href) continue;
      const label = (r.label as string) || (r.item_title as string) || '';
      if (!label) continue;
      nodes.set(r.menu_item_key as number, { label, href, new_tab: r.is_new_tab === 1, children: [] });
      kept.push(r);
    }
    for (const r of kept) {
      const node = nodes.get(r.menu_item_key as number)!;
      if (r.parent_menu_item_key === null) out[code].push(node);
      else nodes.get(r.parent_menu_item_key as number)?.children.push(node); // a parent that is gone takes its children with it
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Entries of a collection

export const entryCols = 'i.content_item_uuid, i.title, i.path, i.summary, i.fields_json, i.manual_position, i.published_at_utc, i.first_published_at_utc, i.slug';

export function toListEntry(r: Record<string, unknown>): ListEntry {
  return {
    uuid: r.content_item_uuid as string,
    title: r.title as string,
    path: r.path as string,
    summary: (r.summary as string) || undefined,
    published_at: ((r.first_published_at_utc ?? r.published_at_utc) as string | null) ?? null,
    manual_position: (r.manual_position as number | null) ?? null,
    fields: json<Record<string, unknown>>(r.fields_json as string, {}),
  };
}

/** Published entries of a collection in one locale; `tagSlug` narrows to one tag. */
export async function listEntries(db: D1Database, col: Pick<CollectionRow, 'collection_key' | 'list_style'>, locale: string, opts: { limit?: number; offset?: number; tagSlug?: string } = {}): Promise<ListEntry[]> {
  const order = col.list_style === 'curated' ? 'i.manual_position IS NULL, i.manual_position, i.title' : 'i.published_at_utc DESC, i.content_item_key DESC';
  const tag = opts.tagSlug ? 'AND i.content_item_key IN (SELECT ct.content_item_key FROM content_tag ct JOIN tag t ON t.tag_key = ct.tag_key WHERE t.collection_key = i.collection_key AND t.locale_code = i.locale_code AND t.slug = ? AND t.deleted_at_utc IS NULL)' : '';
  const binds: unknown[] = [col.collection_key, locale, ...(opts.tagSlug ? [opts.tagSlug] : []), opts.limit ?? 200, opts.offset ?? 0];
  const r = await db
    .prepare(`SELECT ${entryCols} FROM content_item i WHERE i.collection_key = ? AND i.locale_code = ? AND i.status_code = 'published' AND i.deleted_at_utc IS NULL ${tag} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .bind(...binds)
    .all<Record<string, unknown>>();
  return r.results.map(toListEntry);
}

export const countEntries = async (db: D1Database, collectionKey: number, locale: string, tagSlug?: string): Promise<number> =>
  (
    await db
      .prepare(
        `SELECT count(*) AS n FROM content_item i WHERE i.collection_key = ? AND i.locale_code = ? AND i.status_code = 'published' AND i.deleted_at_utc IS NULL ${tagSlug ? 'AND i.content_item_key IN (SELECT ct.content_item_key FROM content_tag ct JOIN tag t ON t.tag_key = ct.tag_key WHERE t.collection_key = i.collection_key AND t.locale_code = i.locale_code AND t.slug = ? AND t.deleted_at_utc IS NULL)' : ''}`,
      )
      .bind(collectionKey, locale, ...(tagSlug ? [tagSlug] : []))
      .first<{ n: number }>()
  )?.n ?? 0;

// ---------------------------------------------------------------------------------------------------------------
// What a body references: snippets, media, forms, collections

const FIELD_MEDIA = ['cover_image', 'cover_media'] as const;

export interface Refs {
  /** Snippet bodies by the uuid a block names. */
  snippets: Record<string, Block[]>;
  /** Cache tags for every snippet that was used (the uuid named and, for a translation, the one rendered). */
  snippetTags: string[];
  blocks: Block[];
  media: string[];
  forms: string[];
  collections: string[];
}

const chunks = <T>(list: T[], n: number): T[][] => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const marks = (n: number) => Array.from({ length: n }, () => '?').join(',');

/** Collect a body's references, following snippets (up to the depth the theme renders). Missing snippets are skipped. */
export async function collectRefs(db: D1Database, site: Pick<SiteInfo, 'site_key'>, locale: string, blocks: Block[], extraMedia: (string | null | undefined)[] = []): Promise<Refs> {
  const snippets: Record<string, Block[]> = {};
  const snippetTags = new Set<string>();
  let all: Block[] = [...blocks];
  let level = blocks;
  for (let round = 0; round < 3; round++) {
    const want = [...new Set(blockSnippets(level))].filter((u) => !(u in snippets));
    if (!want.length) break;
    level = [];
    for (const part of chunks(want, 50)) {
      // The snippet in the page's locale from the same translation group (the named one itself when it already is).
      const r = await db
        .prepare(
          `SELECT s.snippet_uuid AS ref, t.snippet_uuid AS used, t.blocks_json FROM snippet s
             JOIN snippet t ON t.translation_uuid = s.translation_uuid AND t.locale_code = ? AND t.deleted_at_utc IS NULL
            WHERE s.site_key = ? AND s.snippet_uuid IN (${marks(part.length)}) AND s.deleted_at_utc IS NULL`,
        )
        .bind(locale, site.site_key, ...part)
        .all<{ ref: string; used: string; blocks_json: string }>();
      const found = new Set<string>();
      for (const row of r.results) {
        found.add(row.ref);
        snippets[row.ref] = cleanBlocks(json<unknown>(row.blocks_json, []));
        snippetTags.add(`snippet:${row.ref}`).add(`snippet:${row.used}`);
        level.push(...snippets[row.ref]!);
      }
      const rest = part.filter((u) => !found.has(u));
      if (rest.length) {
        // No translation in this locale: fall back to the snippet as named.
        const f = await db.prepare(`SELECT snippet_uuid AS ref, blocks_json FROM snippet WHERE site_key = ? AND snippet_uuid IN (${marks(rest.length)}) AND deleted_at_utc IS NULL`).bind(site.site_key, ...rest).all<{ ref: string; blocks_json: string }>();
        for (const row of f.results) {
          snippets[row.ref] = cleanBlocks(json<unknown>(row.blocks_json, []));
          snippetTags.add(`snippet:${row.ref}`);
          level.push(...snippets[row.ref]!);
        }
        // A named snippet that is gone still carries its tag, so recreating or restoring it purges the page.
        for (const u of rest) snippetTags.add(`snippet:${u}`);
      }
    }
    all = all.concat(level);
  }
  const media = new Set<string>(blockMedia(all));
  for (const m of extraMedia) if (m) media.add(m);
  const forms = new Set<string>();
  const collections = new Set<string>(blockCollections(all));
  walkBlocks(all, (b) => {
    if (b.type === 'form') forms.add(b.form_uuid);
  });
  return { snippets, snippetTags: [...snippetTags], blocks: all, media: [...media], forms: [...forms], collections: [...collections] };
}

export const fieldMedia = (fields: Record<string, unknown>): string[] => FIELD_MEDIA.map((k) => fields[k]).filter((v): v is string => typeof v === 'string' && v !== '');

export interface MediaInfo {
  /** Variant URLs by wanted width (absent when no media host is configured or the width has no variant). */
  urls: Partial<Record<640 | 1280 | 2400, string>>;
  share: string | null;
  alt: string;
}

/**
 * Where media URLs point. Production: `https://<MEDIA_HOST>` (the R2 custom domain). Local/demo (MEDIA_HOST unset or a
 * `.localhost` name, which no DNS serves): `/media` on the site itself, answered from R2 by serveLocalMedia().
 */
export function mediaBase(mediaHost: string | undefined): string {
  const h = (mediaHost ?? '').trim().toLowerCase();
  return isLocalMediaHost(h) ? LOCAL_MEDIA_PREFIX : `https://${h}`;
}
export const LOCAL_MEDIA_PREFIX = '/media';
export const isLocalMediaHost = (h: string | undefined): boolean => {
  const v = (h ?? '').trim().toLowerCase();
  return v === '' || v === 'localhost' || v.endsWith('.localhost');
};

/** Media rows for the given uuids as URLs under `base` (mediaBase(); standards/EDITING.md: images come straight from R2). */
export async function loadMedia(db: D1Database, uuids: string[], base: string, locale: string): Promise<Record<string, MediaInfo>> {
  const out: Record<string, MediaInfo> = {};
  for (const part of chunks([...new Set(uuids)], 80)) {
    const r = await db.prepare(`SELECT media_uuid, current_version, is_document, variants_json, alt_json FROM media WHERE media_uuid IN (${marks(part.length)}) AND deleted_at_utc IS NULL`).bind(...part).all<Record<string, unknown>>();
    for (const m of r.results) {
      const variants = json<{ code: string }[]>(m.variants_json as string, []);
      const widths = variants.filter((v) => /^\d+$/.test(v.code)).map((v) => Number(v.code)).sort((a, b) => a - b);
      const url = (code: string, ext: string) => (m.is_document !== 1 ? `${base}/${m.media_uuid as string}/v${m.current_version as number}/${code}.${ext}` : null);
      const urls: MediaInfo['urls'] = {};
      for (const w of [640, 1280, 2400] as const) {
        const code = widths.find((x) => x >= w) ?? widths[widths.length - 1];
        const u = code === undefined ? null : url(String(code), 'webp');
        if (u) urls[w] = u;
      }
      const alts = json<Record<string, string>>(m.alt_json as string, {});
      out[m.media_uuid as string] = { urls, share: variants.some((v) => v.code === 'share') ? url('share', 'jpg') : null, alt: alts[locale] ?? alts.en ?? '' };
    }
  }
  return out;
}

export async function loadForms(db: D1Database, siteKey: number, uuids: string[]): Promise<{ forms: Record<string, ThemeForm>; defs: Record<string, FormRow> }> {
  const forms: Record<string, ThemeForm> = {};
  const defs: Record<string, FormRow> = {};
  for (const part of chunks(uuids, 50)) {
    const r = await db.prepare(`SELECT form_definition_uuid, display, fields_json, settings_json FROM form_definition WHERE site_key = ? AND form_definition_uuid IN (${marks(part.length)}) AND deleted_at_utc IS NULL`).bind(siteKey, ...part).all<FormRow>();
    for (const f of r.results) {
      defs[f.form_definition_uuid] = f;
      forms[f.form_definition_uuid] = { display: f.display, fields: json<ThemeForm['fields']>(f.fields_json, []) };
    }
  }
  return { forms, defs };
}

export interface FormRow {
  form_definition_uuid: string;
  display: string;
  fields_json: string;
  settings_json: string;
}

/** Whether a form's settings turn Turnstile on (the default). */
export const formUsesTurnstile = (f: Pick<FormRow, 'settings_json'>): boolean => json<{ turnstile?: boolean }>(f.settings_json, {}).turnstile !== false;
