// SEO helpers shared by the admin (pre-publish checks) and the site renderer (standards/CONTENT_MODEL.md section 9).

export const SEO_TITLE_MAX = 60;
export const SEO_DESCRIPTION_MIN = 70;
export const SEO_DESCRIPTION_MAX = 160;

/** Fill the site's title pattern ("%s | Site name") with a page title. A pattern without %s is used as a suffix. */
export function seoTitle(pattern: string, title: string): string {
  const t = title.trim();
  if (!pattern) return t;
  return pattern.includes('%s') ? pattern.replace('%s', () => t) : `${t} ${pattern}`.trim();
}

/** Cut text at a word edge with an ellipsis. */
export function truncate(text: string, max: number): string {
  const s = text.replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.;:-]+$/, '')}…`;
}

export interface SeoInput {
  title: string;
  summary: string;
  seo_title: string;
  seo_description: string;
  canonical_url: string | null;
  is_noindex: boolean;
}

export interface Check {
  code: string;
  /** error blocks Publish; warning is shown but does not. */
  level: 'error' | 'warning';
  field?: string;
}

/** Pre-publish checks that need only the item's own text (alt text and links are checked by the caller). */
export function seoChecks(i: SeoInput): Check[] {
  const out: Check[] = [];
  if (!i.title.trim()) out.push({ code: 'title_missing', level: 'error', field: 'title' });
  const t = (i.seo_title || i.title).trim();
  if (t.length > SEO_TITLE_MAX) out.push({ code: 'seo_title_long', level: 'warning', field: 'seo_title' });
  const d = (i.seo_description || i.summary).trim();
  if (!d) out.push({ code: 'seo_description_missing', level: 'warning', field: 'seo_description' });
  else if (d.length < SEO_DESCRIPTION_MIN) out.push({ code: 'seo_description_short', level: 'warning', field: 'seo_description' });
  else if (d.length > SEO_DESCRIPTION_MAX) out.push({ code: 'seo_description_long', level: 'warning', field: 'seo_description' });
  if (i.canonical_url !== null && !i.canonical_url.startsWith('https://')) out.push({ code: 'canonical_not_https', level: 'error', field: 'canonical_url' });
  return out;
}

/** hreflang entries for a translation group: every published member, plus x-default for the default locale. */
export function hreflang(members: { locale: string; url: string; is_default: boolean }[]): { hreflang: string; href: string }[] {
  const out = members.map((m) => ({ hreflang: m.locale, href: m.url }));
  const def = members.find((m) => m.is_default);
  if (def) out.push({ hreflang: 'x-default', href: def.url });
  return out;
}
