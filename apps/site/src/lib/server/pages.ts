// Builds the PageView (and its cache tags) for every kind of HTML page: items, collection indexes, tag archives,
// search results, previews and the themed 404. Reads D1 through content.ts; knows nothing about Svelte or HTTP caching.

import type { Block } from '@tpl/core/blocks';
import { splitsByEvent, type ListEntry } from '@tpl/core/collections';
import type { MenuLink, ThemeCollection, ThemeItem } from '@tpl/theme';
import {
  buildMenus,
  collectionFields,
  collectionsStmt,
  collectRefs,
  countEntries,
  fieldMedia,
  listEntries,
  loadForms,
  loadMedia,
  mediaBase,
  menuStmt,
  parseSettings,
  settingsStmt,
  type CollectionRow,
  type ItemData,
  type ItemRow,
  type MediaInfo,
  type Settings,
} from './content.ts';
import { numVar, type SiteEnv } from './env.ts';
import { FEED_MIME_SHORT, FEED_NAMES } from './feeds.ts';
import { buildHead, jsonLdFor, type FeedLink } from './seo.ts';
import { baseUrl, type SiteInfo } from './site.ts';
import type { PageView } from './view.ts';

/** Largest tag list a response carries (the header limit is 16 KB; uuid tags are ~50 bytes). */
export const MAX_TAGS = 120;

export interface Shared {
  settings: Settings;
  collections: CollectionRow[];
  menus: ReturnType<typeof buildMenus>;
}

export interface RenderCtx {
  env: SiteEnv;
  site: SiteInfo;
  url: URL;
  locale: string;
  /** '' for the default locale, else '/es'. */
  prefix: string;
  base: string;
  shared: Shared;
  now: Date;
}

/** The statements that load what every page of a site and locale needs; parseShared reads their results. */
export const sharedStmts = (db: D1Database, site: Pick<SiteInfo, 'site_key'>, locale: string): D1PreparedStatement[] => [settingsStmt(db, site.site_key), collectionsStmt(db, site.site_key), menuStmt(db, site.site_key, locale)];

export const parseShared = (r: Record<string, unknown>[][]): Shared => ({
  settings: parseSettings(r[0] as { setting_code: string; value_json: string }[]),
  collections: r[1] as unknown as CollectionRow[],
  menus: buildMenus(r[2]!),
});

export async function loadShared(db: D1Database, site: SiteInfo, locale: string): Promise<Shared> {
  return parseShared((await db.batch<Record<string, unknown>>(sharedStmts(db, site, locale))).map((x) => x.results));
}

export const siteNameOf = (c: Pick<RenderCtx, 'env' | 'site' | 'shared'>): string => c.shared.settings.site_name || c.env.PROJECT_NAME || c.site.code;

/** Header/footer scripts: https URLs on an allow-listed origin only (the same rule the settings API enforces on save). */
export function allowedScripts(urls: readonly string[], origins: readonly string[]): string[] {
  return urls.filter((u) => {
    let url: URL;
    try {
      url = new URL(u);
    } catch {
      return false;
    }
    return url.protocol === 'https:' && !url.username && !url.password && u === u.trim() && origins.some((o) => u.startsWith(`${o}/`) && url.origin === o);
  });
}

/** Tags every page of a site and locale carries. */
export const baseTags = (c: Pick<RenderCtx, 'site' | 'locale'>): string[] => [`site:${c.site.code}`, `locale:${c.locale}`, 'menu:header', 'menu:footer', 'settings'];

const capTags = (tags: string[]): string[] => [...new Set(tags)].slice(0, MAX_TAGS);

export interface Built {
  status: number;
  view: PageView;
  tags: string[];
  noindex: boolean;
  /** The page holds a form that shows the Turnstile widget (the CSP then allows it). */
  turnstile: boolean;
  cacheable: boolean;
}

function chromeFor(c: RenderCtx, over: Partial<PageView['chrome']> = {}, alternates: { locale: string; href: string }[] = []): PageView['chrome'] {
  const s = c.shared.settings;
  const toLink = (e: ReturnType<typeof buildMenus>['header'][number]): MenuLink => ({ label: e.label, href: e.href, new_tab: e.new_tab, children: e.children.map(toLink) });
  return {
    homeHref: `${c.prefix}/`,
    menus: { header: c.shared.menus.header.map(toLink), footer: c.shared.menus.footer.map(toLink) },
    social: s.social_links,
    alternates,
    headScripts: allowedScripts(s.header_scripts, s.code_injection_script_origins),
    footScripts: allowedScripts(s.footer_scripts, s.code_injection_script_origins),
    rumTag: c.site.rum_site_tag,
    version: c.env.VERSION ?? 'dev',
    turnstileSiteKey: '',
    banner: '',
    searchAction: `${c.prefix}/search`,
    formResult: '',
    ...over,
  };
}

const emptyView = (c: RenderCtx, kind: PageView['kind'], item: ThemeItem, head: PageView['head'], chrome: PageView['chrome']): PageView => ({
  kind,
  locale: c.locale,
  siteName: siteNameOf(c),
  head,
  item,
  chrome,
  media: {},
  snippets: {},
  forms: {},
  collections: {},
  today: c.now.toISOString().slice(0, 10),
});

const pageParam = (url: URL): number => {
  const n = Number(url.searchParams.get('page') ?? '1');
  return Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : 1;
};

const feedLinks = (c: RenderCtx, col: CollectionRow, tagSlug?: string): FeedLink[] =>
  col.has_feed === 1
    ? (['rss', 'atom', 'json'] as const).map((f) => ({ type: FEED_MIME_SHORT[f], title: `${col.label}${tagSlug ? ` (${tagSlug})` : ''}`, href: `${c.base}${c.prefix}${col.path_prefix}${tagSlug ? `tag/${tagSlug}/` : ''}${FEED_NAMES[f]}` }))
    : [];

export const mediaView = (m: Record<string, MediaInfo>): PageView['media'] => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, { urls: v.urls, alt: v.alt }]));
const imageOf = (m: Record<string, MediaInfo>, uuid: string | null | undefined): string | null => (uuid ? (m[uuid]?.share ?? m[uuid]?.urls[1280] ?? null) : null);

/** Entries a collection_list block shows, as theme collections by code. */
async function themeCollections(c: RenderCtx, codes: string[]): Promise<{ collections: Record<string, ThemeCollection>; covers: string[] }> {
  const out: Record<string, ThemeCollection> = {};
  const covers: string[] = [];
  for (const code of codes) {
    const col = c.shared.collections.find((x) => x.collection_code === code);
    if (!col) continue;
    const entries = await listEntries(c.env.DB, col, c.locale);
    covers.push(...entries.flatMap((e) => fieldMedia(e.fields)));
    out[code] = { code, label: col.label, list_style: col.list_style, show_dates: col.show_dates === 1, fields: collectionFields(col), path_prefix: col.path_prefix, entries };
  }
  return { collections: out, covers };
}

// ---------------------------------------------------------------------------------------------------------------
// One item (published page, entry, or a draft for preview)

export interface ItemOptions {
  preview?: boolean;
  formResult?: 'sent' | 'error' | '';
}

export async function itemPage(c: RenderCtx, row: ItemRow, data: ItemData, opts: ItemOptions = {}): Promise<Built> {
  const db = c.env.DB;
  const s = c.shared.settings;
  const col = row.collection_key === null ? null : (c.shared.collections.find((x) => x.collection_key === row.collection_key) ?? null);
  const refs = await collectRefs(db, c.site, c.locale, data.blocks, [...fieldMedia(data.fields), data.share_media_uuid, s.share_media_uuid]);
  const lists = await themeCollections(c, refs.collections);
  const [media, forms, alt, authors] = await Promise.all([
    loadMedia(db, [...refs.media, ...lists.covers], mediaBase(c.env.MEDIA_HOST), c.locale),
    loadForms(db, c.site.site_key, refs.forms),
    db.prepare("SELECT locale_code, path FROM content_item WHERE translation_uuid = ? AND status_code = 'published' AND deleted_at_utc IS NULL ORDER BY locale_code").bind(row.translation_uuid).all<{ locale_code: string; path: string }>(),
    row.content_kind_code === 'entry'
      ? db.prepare('SELECT a.display_name FROM content_author ca JOIN author a ON a.author_key = ca.author_key WHERE ca.content_item_key = ? AND a.deleted_at_utc IS NULL ORDER BY ca.sort_order, a.author_key').bind(row.content_item_key).all<{ display_name: string }>()
      : Promise.resolve({ results: [] as { display_name: string }[] }),
  ]);

  const members = alt.results.map((m) => ({ locale: m.locale_code, url: `${c.base}${m.path}`, is_default: m.locale_code === c.site.default_locale }));
  const alternates = opts.preview ? [] : alt.results.filter((m) => m.locale_code !== c.locale).map((m) => ({ locale: m.locale_code, href: m.path }));
  const firstImage = fieldMedia(data.fields)[0] ?? refs.media.find((u) => media[u]);
  const image = imageOf(media, data.share_media_uuid) ?? imageOf(media, firstImage) ?? imageOf(media, s.share_media_uuid);
  const noindex = !c.site.is_launched || c.site.is_preview || data.is_noindex || opts.preview === true;
  const url = `${c.base}${row.path}`;
  const description = data.seo_description || data.summary || s.seo_description;
  const feeds = col ? feedLinks(c, col) : [];
  const siteName = siteNameOf(c);
  const head = buildHead({
    base: c.base,
    path: row.path,
    locale: c.locale,
    siteName,
    titlePattern: s.seo_title_pattern,
    defaultDescription: s.seo_description,
    isHome: row.content_kind_code === 'home',
    itemTitle: data.title,
    seoTitle: data.seo_title,
    seoDescription: data.seo_description,
    summary: data.summary,
    canonicalUrl: data.canonical_url,
    noindex,
    image,
    ogType: row.content_kind_code === 'entry' ? 'article' : 'website',
    published: row.first_published_at_utc ?? row.published_at_utc,
    members,
    feeds,
    jsonld: jsonLdFor({
      kind: row.content_kind_code,
      collection: col ? { code: col.collection_code, fields: collectionFields(col), show_dates: col.show_dates === 1 } : null,
      url,
      title: data.title,
      description,
      image,
      fields: data.fields,
      authors: authors.results.map((a) => a.display_name),
      siteName,
      firstPublished: row.first_published_at_utc ?? row.published_at_utc,
      modified: row.published_at_utc,
      locale: c.locale,
    }),
  });

  const usesForm = refs.forms.length > 0 && Object.keys(forms.forms).length > 0;
  const turnstile = usesForm && !!c.env.TURNSTILE_SITEKEY && !!c.env.TURNSTILE_SECRET && Object.values(forms.defs).some((d) => (JSON.parse(d.settings_json) as { turnstile?: boolean }).turnstile !== false);
  const item: ThemeItem = { kind: row.content_kind_code, title: data.title, summary: data.summary, path: row.path, fields: data.fields, blocks: data.blocks as Block[], published_at: row.first_published_at_utc ?? row.published_at_utc };
  const view = emptyView(c, 'item', item, head, chromeFor(c, { turnstileSiteKey: turnstile ? c.env.TURNSTILE_SITEKEY! : '', formResult: opts.formResult ?? '', banner: opts.preview ? 'Preview of an unpublished draft. Only people with this link can see it.' : '' }, alternates));
  view.media = mediaView(media);
  view.snippets = refs.snippets;
  view.forms = forms.forms;
  view.collections = lists.collections;

  const tags = capTags([
    ...baseTags(c),
    `item:${row.content_item_uuid}`,
    `kind:${row.content_kind_code}`,
    ...(row.collection_code ? [`collection:${row.collection_code}`] : []),
    ...refs.collections.map((x) => `collection:${x}`),
    ...refs.snippetTags,
    ...refs.forms.map((f) => `form:${f}`),
    ...Object.keys(media).map((m) => `media:${m}`),
  ]);
  return { status: 200, view, tags, noindex, turnstile, cacheable: !opts.preview && !opts.formResult };
}

// ---------------------------------------------------------------------------------------------------------------
// Collection index and tag archive

export async function collectionPage(c: RenderCtx, col: CollectionRow, tag: { slug: string; display: string } | null): Promise<Built | null> {
  const db = c.env.DB;
  const s = c.shared.settings;
  const fields = collectionFields(col);
  const paged = (col.list_style === 'feed' || col.list_style === 'grid') && !splitsByEvent(fields);
  const total = await countEntries(db, col.collection_key, c.locale, tag?.slug);
  const pages = paged ? Math.max(1, Math.ceil(total / col.page_size)) : 1;
  const page = paged ? pageParam(c.url) : 1;
  if (page > pages) return null;
  const entries: ListEntry[] = await listEntries(db, col, c.locale, paged ? { limit: col.page_size, offset: (page - 1) * col.page_size, ...(tag ? { tagSlug: tag.slug } : {}) } : { limit: 500, ...(tag ? { tagSlug: tag.slug } : {}) });
  const media = await loadMedia(db, [...entries.flatMap((e) => fieldMedia(e.fields)), s.share_media_uuid ?? ''].filter(Boolean), mediaBase(c.env.MEDIA_HOST), c.locale);
  const basePath = `${c.prefix}${col.path_prefix}${tag ? `tag/${tag.slug}/` : ''}`;
  const title = tag ? `${col.label}: ${tag.display}` : col.label;
  const item: ThemeItem = {
    kind: 'collection',
    title,
    summary: '',
    path: basePath,
    fields: {},
    blocks: [{ type: 'collection_list', collection: col.collection_code, limit: Math.max(col.page_size, 500) }],
  };
  const siteName = siteNameOf(c);
  const noindex = !c.site.is_launched || c.site.is_preview;
  const feeds = feedLinks(c, col, tag?.slug);
  const head = buildHead({
    base: c.base,
    path: basePath,
    locale: c.locale,
    siteName,
    titlePattern: s.seo_title_pattern,
    defaultDescription: s.seo_description,
    isHome: false,
    itemTitle: title,
    seoTitle: '',
    seoDescription: '',
    summary: '',
    canonicalUrl: null,
    noindex,
    image: imageOf(media, s.share_media_uuid),
    ogType: 'website',
    members: tag ? [] : c.site.locales.map((l) => ({ locale: l, url: `${c.base}${l === c.site.default_locale ? '' : `/${l}`}${col.path_prefix}`, is_default: l === c.site.default_locale })),
    feeds,
    search: page > 1 ? `?page=${page}` : '',
  });
  const alternates = tag ? [] : c.site.locales.filter((l) => l !== c.locale).map((l) => ({ locale: l, href: `${l === c.site.default_locale ? '' : `/${l}`}${col.path_prefix}` }));
  const view = emptyView(c, 'collection', item, head, chromeFor(c, {}, alternates));
  view.media = mediaView(media);
  view.collections = { [col.collection_code]: { code: col.collection_code, label: col.label, list_style: col.list_style, show_dates: col.show_dates === 1, fields, path_prefix: col.path_prefix, entries } };
  view.list = {
    page,
    pages,
    prevHref: page > 1 ? `${basePath}${page > 2 ? `?page=${page - 1}` : ''}` : '',
    nextHref: page < pages ? `${basePath}?page=${page + 1}` : '',
    feeds: feeds.map((f) => ({ type: f.type, title: f.title, href: f.href })),
    title,
  };
  const tags = capTags([...baseTags(c), `kind:entry`, `collection:${col.collection_code}`, ...Object.keys(media).map((m) => `media:${m}`)]);
  return { status: 200, view, tags, noindex, turnstile: false, cacheable: true };
}

// ---------------------------------------------------------------------------------------------------------------
// Search results, 404

const T = {
  en: { search: 'Search', notFound: 'Page not found', notFoundText: 'The page you asked for does not exist or has moved.', home: 'Back to the home page' },
  es: { search: 'Buscar', notFound: 'Página no encontrada', notFoundText: 'La página que buscas no existe o se ha movido.', home: 'Volver al inicio' },
} as const;
const words = (locale: string) => T[locale.slice(0, 2) as 'en' | 'es'] ?? T.en;

export function searchPage(c: RenderCtx, q: string, hits: { uuid: string; title: string; path: string; excerpt: string }[], searched: boolean, status = 200): Built {
  const w = words(c.locale);
  const item: ThemeItem = { kind: 'search', title: w.search, summary: '', path: `${c.prefix}/search`, fields: {}, blocks: [] };
  const head = buildHead({ base: c.base, path: item.path, locale: c.locale, siteName: siteNameOf(c), titlePattern: c.shared.settings.seo_title_pattern, defaultDescription: '', isHome: false, itemTitle: w.search, seoTitle: '', seoDescription: '', summary: '', canonicalUrl: null, noindex: true, image: null, ogType: 'website', members: [], feeds: [] });
  const view = emptyView(c, 'search', item, head, chromeFor(c));
  view.search = { q, hits, searched };
  return { status, view, tags: baseTags(c), noindex: true, turnstile: false, cacheable: false };
}

export function notFoundPage(c: RenderCtx): Built {
  const w = words(c.locale);
  const item: ThemeItem = {
    kind: 'notfound',
    title: w.notFound,
    summary: w.notFoundText,
    path: c.url.pathname,
    fields: {},
    blocks: [{ type: 'button', label: w.home, url: `${c.prefix}/`, style: 'primary' }],
  };
  const head = buildHead({ base: c.base, path: c.url.pathname, locale: c.locale, siteName: siteNameOf(c), titlePattern: c.shared.settings.seo_title_pattern, defaultDescription: '', isHome: false, itemTitle: w.notFound, seoTitle: '', seoDescription: '', summary: '', canonicalUrl: null, noindex: true, image: null, ogType: 'website', members: [], feeds: [] });
  const view = emptyView(c, 'notfound', item, head, chromeFor(c));
  return { status: 404, view, tags: baseTags(c), noindex: true, turnstile: false, cacheable: false };
}

export const cacheTtl = (env: SiteEnv): number => numVar(env.CACHE_TTL_SECONDS, 86400, 60, 31_536_000);
export { baseUrl };
