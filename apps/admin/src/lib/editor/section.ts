// Which kinds the Pages section lists, and the site/locale a screen works on when the switchers say "all".
// Entries have one screen per collection instead (EntriesSection.svelte, /entries/<collection>).
import type { SessionSite } from '../stores/session.svelte.ts';

export type SectionId = 'pages';
export const SECTION_KINDS: Record<SectionId, readonly string[]> = { pages: ['home', 'page', 'landing'] };
export const SECTION_ROUTE: Record<SectionId, string> = { pages: '/pages' };

/** The chosen site, else the first one; the chosen locale if that site has it, else the site's default. */
export function workingScope(sites: readonly SessionSite[], site: string, locale: string): { site: string; locale: string } {
  const s = sites.find((x) => x.site_code === site) ?? sites[0];
  if (!s) return { site, locale };
  return { site: s.site_code, locale: s.locales.includes(locale) ? locale : (s.default_locale ?? s.locales[0] ?? locale) };
}
