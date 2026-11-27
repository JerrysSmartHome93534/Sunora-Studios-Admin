/** `path` with ?site= and ?locale= added, joining with & when `path` already has a query. */
export function withScope(path: string, site: string | null | undefined, locale: string | null | undefined): string {
  const q = new URLSearchParams();
  if (site) q.set('site', site);
  if (locale) q.set('locale', locale);
  const s = q.toString();
  return s ? `${path}${path.includes('?') ? '&' : '?'}${s}` : path;
}
