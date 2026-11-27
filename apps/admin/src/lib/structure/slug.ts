// Slugs for tags and authors: the same rule as the Worker (packages/core kinds.ts SLUG_RE and slugify).
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80)
      .replace(/-+$/, '') || 'untitled'
  );
}

export type SlugProblem = 'too_long' | 'invalid' | 'taken';
/** Why a typed slug is not acceptable, or null. An empty slug is fine (the server makes one from the name). */
export function slugProblem(slug: string, taken: readonly string[] = []): SlugProblem | null {
  if (!slug) return null;
  if (slug.length > 100) return 'too_long';
  if (!SLUG_RE.test(slug)) return 'invalid';
  return taken.includes(slug) ? 'taken' : null;
}

/** https links only, as the author form needs. */
export const isHttpsUrl = (u: string): boolean => /^https:\/\/[^\s]+$/.test(u.trim());
