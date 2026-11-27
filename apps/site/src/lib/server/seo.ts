// <head> data for a page: title, description, canonical, Open Graph, Twitter, hreflang, feed links and JSON-LD
// (standards/CONTENT_MODEL.md section 9). Pure functions: the Svelte layer only prints what they return.

import { hreflang as hreflangEntries, seoTitle, truncate } from '@tpl/core/seo';
import type { Event, Article, BlogPosting, ScholarlyArticle, WebPage, WithContext } from 'schema-dts';

export interface FeedLink {
  type: string;
  title: string;
  href: string;
}

export interface HeadMeta {
  title: string;
  description: string;
  canonical: string;
  /** Meta robots content, or '' for the default (index, follow). */
  robots: string;
  og: Record<string, string>;
  twitter: Record<string, string>;
  hreflang: { hreflang: string; href: string }[];
  feeds: FeedLink[];
  /** JSON-LD as a string safe to place inside <script type="application/ld+json">. */
  jsonld: string;
}

/** JSON for a script data block: `<` escaped so the text can never close the element. */
export const safeJson = (v: unknown): string => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export interface HeadInput {
  base: string;
  path: string;
  locale: string;
  siteName: string;
  titlePattern: string;
  defaultDescription: string;
  isHome: boolean;
  itemTitle: string;
  seoTitle: string;
  seoDescription: string;
  summary: string;
  canonicalUrl: string | null;
  noindex: boolean;
  /** Absolute URL of the share image, if any. */
  image: string | null;
  ogType: 'website' | 'article';
  published?: string | null;
  members: { locale: string; url: string; is_default: boolean }[];
  feeds: FeedLink[];
  jsonld?: object | null;
  /** Query string for the canonical (a list page's ?page=2). */
  search?: string;
}

export function buildHead(i: HeadInput): HeadMeta {
  const raw = i.seoTitle || i.itemTitle;
  const title = i.isHome && !i.seoTitle ? i.siteName || i.itemTitle : seoTitle(i.titlePattern, raw);
  const description = truncate(i.seoDescription || i.summary || i.defaultDescription, 160);
  const canonical = i.canonicalUrl ?? `${i.base}${i.path}${i.search ?? ''}`;
  const og: Record<string, string> = { 'og:title': title, 'og:type': i.ogType, 'og:url': canonical, 'og:locale': i.locale };
  if (i.siteName) og['og:site_name'] = i.siteName;
  if (description) og['og:description'] = description;
  if (i.image) og['og:image'] = i.image;
  if (i.ogType === 'article' && i.published) og['article:published_time'] = i.published;
  const twitter: Record<string, string> = { 'twitter:card': i.image ? 'summary_large_image' : 'summary', 'twitter:title': title };
  if (description) twitter['twitter:description'] = description;
  if (i.image) twitter['twitter:image'] = i.image;
  return {
    title,
    description,
    canonical,
    robots: i.noindex ? 'noindex, nofollow' : '',
    og,
    twitter,
    hreflang: i.members.length > 1 ? hreflangEntries(i.members) : [],
    feeds: i.feeds,
    jsonld: i.jsonld ? safeJson(i.jsonld) : '',
  };
}

// ---------------------------------------------------------------------------------------------------------------
// JSON-LD

export interface LdInput {
  kind: string;
  /** Entry of a collection (its code and the extra fields the collection has). */
  collection: { code: string; fields: readonly string[]; show_dates: boolean } | null;
  url: string;
  title: string;
  description: string;
  image: string | null;
  fields: Record<string, unknown>;
  authors: string[];
  siteName: string;
  firstPublished: string | null;
  modified: string | null;
  locale: string;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const doiUrl = (doi: string): string => (/^https?:\/\//i.test(doi) ? doi : `https://doi.org/${doi.replace(/^doi:\s*/i, '')}`);

/** Event for entries with an event date; ScholarlyArticle for a publication (doi or venue); BlogPosting or Article for other entries; WebPage for pages. */
export function jsonLdFor(i: LdInput): WithContext<Article | BlogPosting | ScholarlyArticle | Event | WebPage> {
  const people = i.authors.map((name) => ({ '@type': 'Person' as const, name }));
  const publisher = i.siteName ? { '@type': 'Organization' as const, name: i.siteName } : undefined;
  const common = {
    '@context': 'https://schema.org' as const,
    url: i.url,
    inLanguage: i.locale,
    ...(i.image ? { image: i.image } : {}),
    ...(i.description ? { description: i.description } : {}),
  };
  if (i.kind !== 'entry') return { ...common, '@type': 'WebPage', name: i.title, ...(i.modified ? { dateModified: i.modified } : {}) };
  const eventDate = str(i.fields.event_date);
  if (eventDate) {
    const place = str(i.fields.location);
    return {
      ...common,
      '@type': 'Event',
      name: i.title,
      startDate: eventDate,
      ...(str(i.fields.event_end) ? { endDate: str(i.fields.event_end) } : {}),
      ...(place ? { location: { '@type': 'Place', name: place } } : {}),
      ...(publisher ? { organizer: publisher } : {}),
    };
  }
  const base = {
    ...common,
    headline: i.title,
    ...(i.firstPublished ? { datePublished: i.firstPublished } : {}),
    ...(i.modified ? { dateModified: i.modified } : {}),
    ...(people.length ? { author: people } : {}),
    ...(publisher ? { publisher } : {}),
  };
  const doi = str(i.fields.doi);
  const venue = str(i.fields.venue);
  if (doi || venue) {
    return {
      ...base,
      '@type': 'ScholarlyArticle',
      ...(doi ? { sameAs: doiUrl(doi), identifier: doi } : {}),
      ...(venue ? { isPartOf: { '@type': 'Periodical', name: venue } } : {}),
    };
  }
  return { ...base, '@type': i.collection?.show_dates ? 'BlogPosting' : 'Article' };
}

// ---------------------------------------------------------------------------------------------------------------
// sitemap.xml and robots.txt

const xmlEsc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export { xmlEsc };

export interface SitemapRow {
  uuid: string;
  translation_uuid: string;
  locale: string;
  path: string;
  lastmod: string | null;
}

/** sitemap.xml: one <url> per published, indexable item in every locale, with xhtml:link alternates for translation groups. */
export function sitemapXml(base: string, rows: SitemapRow[], defaultLocale: string, all: SitemapRow[] = rows): string {
  const groups = new Map<string, SitemapRow[]>();
  for (const r of all) groups.set(r.translation_uuid, [...(groups.get(r.translation_uuid) ?? []), r]);
  const urls = rows.map((r) => {
    const g = groups.get(r.translation_uuid) ?? [r];
    const alts = g.length > 1 ? hreflangEntries(g.map((m) => ({ locale: m.locale, url: `${base}${m.path}`, is_default: m.locale === defaultLocale }))) : [];
    return [
      '  <url>',
      `    <loc>${xmlEsc(base + r.path)}</loc>`,
      ...(r.lastmod ? [`    <lastmod>${xmlEsc(r.lastmod)}</lastmod>`] : []),
      ...alts.map((a) => `    <xhtml:link rel="alternate" hreflang="${xmlEsc(a.hreflang)}" href="${xmlEsc(a.href)}"/>`),
      '  </url>',
    ].join('\n');
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`;
}

/** A sitemap index pointing at /sitemap-1.xml … /sitemap-<pages>.xml. */
export function sitemapIndexXml(base: string, pages: number, lastmod: string | null): string {
  const items = Array.from({ length: pages }, (_, i) => ['  <sitemap>', `    <loc>${xmlEsc(`${base}/sitemap-${i + 1}.xml`)}</loc>`, ...(lastmod ? [`    <lastmod>${xmlEsc(lastmod)}</lastmod>`] : []), '  </sitemap>'].join('\n'));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items.join('\n')}\n</sitemapindex>\n`;
}

/** robots.txt: disallow everything until the site is launched (and on preview hosts), else allow with the sitemap. */
export function robotsTxt(base: string, open: boolean): string {
  if (!open) return 'User-agent: *\nDisallow: /\n';
  return `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /preview/\nDisallow: /search\n\nSitemap: ${base}/sitemap.xml\n`;
}
