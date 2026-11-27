// Code-injection allow-list: script ORIGINS only (standards/AUTH.md). Mirrors the Worker's rule (settings.ts ORIGIN_RE),
// so the form can say what is wrong before the save; the Worker still decides.
export const ORIGIN_RE = /^https:\/\/[a-z0-9][a-z0-9.-]*(:\d{1,5})?$/;

export type OriginProblem = 'empty' | 'not_https' | 'has_path' | 'wildcard' | 'invalid';
export type OriginCheck = { ok: true; origin: string } | { ok: false; problem: OriginProblem };

export function checkOrigin(input: string): OriginCheck {
  const s = input.trim().toLowerCase();
  if (!s) return { ok: false, problem: 'empty' };
  if (s.includes('*')) return { ok: false, problem: 'wildcard' };
  if (!s.startsWith('https://')) return { ok: false, problem: s.includes('://') ? 'not_https' : 'invalid' };
  // Anything after the host (a path, query, fragment, even a lone slash) is not an origin.
  if (/^https:\/\/[^/?#]*[/?#]/.test(s)) return { ok: false, problem: 'has_path' };
  return ORIGIN_RE.test(s) ? { ok: true, origin: s } : { ok: false, problem: 'invalid' };
}

/** Add an origin to a list: validated, lower-cased, no duplicates, at most `max`. */
export function addOrigin(list: readonly string[], input: string, max = 20): { ok: true; list: string[] } | { ok: false; problem: OriginProblem | 'duplicate' | 'too_many' } {
  const c = checkOrigin(input);
  if (!c.ok) return c;
  if (list.includes(c.origin)) return { ok: false, problem: 'duplicate' };
  if (list.length >= max) return { ok: false, problem: 'too_many' };
  return { ok: true, list: [...list, c.origin] };
}

/** A header/footer script URL is allowed when it is https, has a path, no userinfo, and sits on a listed origin. */
export function scriptAllowed(u: string, origins: readonly string[]): boolean {
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || u !== u.trim()) return false;
  return origins.some((o) => u.startsWith(`${o}/`) && url.origin === o);
}
