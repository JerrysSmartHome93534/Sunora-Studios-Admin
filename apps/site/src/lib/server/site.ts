// Host -> site (standards/DOMAINS.md): site_catalog host_primary and hosts_preview; locale from the path prefix.

export interface SiteInfo {
  site_key: number;
  code: string;
  host_primary: string;
  is_launched: boolean;
  /** The request host is one of hosts_preview: renders the site, but everything written is test data. */
  is_preview: boolean;
  rum_site_tag: string | null;
  locales: string[];
  default_locale: string;
}

interface Loaded {
  at: number;
  rows: (Omit<SiteInfo, 'is_preview'> & { hosts_preview: string[] })[];
}
let cache: Loaded | null = null;
const TTL_MS = 60_000;

export const resetSiteCache = (): void => {
  cache = null;
};

const parseList = (s: string): string[] => {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.toLowerCase()) : [];
  } catch {
    return [];
  }
};

async function load(db: D1Database, now: number): Promise<Loaded> {
  if (cache && now - cache.at < TTL_MS) return cache;
  const [sites, locales] = await db.batch<Record<string, unknown>>([
    db.prepare('SELECT site_key, site_code, host_primary, hosts_preview, is_launched, rum_site_tag FROM site_catalog ORDER BY sort_order, site_key'),
    db.prepare('SELECT site_key, locale_code, is_default FROM site_locale ORDER BY site_key, sort_order, site_locale_key'),
  ]);
  const rows = sites!.results.map((s) => {
    const mine = locales!.results.filter((l) => l.site_key === s.site_key);
    const def = mine.find((l) => l.is_default === 1) ?? mine[0];
    return {
      site_key: s.site_key as number,
      code: s.site_code as string,
      host_primary: (s.host_primary as string).toLowerCase(),
      hosts_preview: parseList(s.hosts_preview as string),
      is_launched: s.is_launched === 1,
      rum_site_tag: (s.rum_site_tag as string | null) ?? null,
      locales: mine.map((l) => l.locale_code as string),
      default_locale: (def?.locale_code as string | undefined) ?? 'en',
    };
  });
  cache = { at: now, rows };
  return cache;
}

/** The site a request host belongs to, or null (unknown host: the caller answers 404). */
export async function siteForHost(db: D1Database, hostname: string, now: number = Date.now()): Promise<SiteInfo | null> {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const { rows } = await load(db, now);
  for (const r of rows) {
    const { hosts_preview, ...site } = r;
    if (host === r.host_primary) return { ...site, is_preview: false };
    if (hosts_preview.includes(host)) return { ...site, is_preview: true };
  }
  return null;
}

/** Locale of a path: a non-default locale prefix (`/es/...`) or the default. `rest` is the path without that prefix. */
export function localeOfPath(site: Pick<SiteInfo, 'locales' | 'default_locale'>, path: string): { locale: string; prefix: string; rest: string } {
  const seg = path.split('/')[1] ?? '';
  if (seg && seg !== site.default_locale && site.locales.includes(seg) && (path === `/${seg}` || path.startsWith(`/${seg}/`))) {
    return { locale: seg, prefix: `/${seg}`, rest: path.slice(seg.length + 1) || '/' };
  }
  return { locale: site.default_locale, prefix: '', rest: path };
}

/** Absolute base URL for canonical, sitemap and feeds: https on the primary host (the request origin on *.localhost dev hosts). */
export function baseUrl(site: Pick<SiteInfo, 'host_primary'>, url: URL): string {
  return url.hostname.endsWith('.localhost') ? url.origin : `https://${site.host_primary}`;
}
