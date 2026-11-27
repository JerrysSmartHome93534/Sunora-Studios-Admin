import { jsonError } from '@tpl/core/http';
import { uuidv7 } from '@tpl/core/ids';
import { json } from '../../data.ts';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** /api requests always carry an identity; null (only /public) is refused. */
export const needActor = (actor: string | null): string | Response => actor ?? jsonError(401, 'unauthorized');

export const bad = (status: number, error: string, extra: Record<string, unknown> = {}): Response => json({ ok: false, error, ...extra }, { status });

export const methodNotAllowed = (): Response => jsonError(405, 'method_not_allowed');

export async function siteKeyOf(db: D1Database, code: string): Promise<number | null> {
  const r = await db.prepare('SELECT site_key FROM site_catalog WHERE site_code = ?').bind(code).first<{ site_key: number }>();
  return r?.site_key ?? null;
}

/** Page of rows: fetch limit + 1 ordered by `keyCol`; next_cursor is the last key returned when more exist. */
export function pageOf<T extends Record<string, unknown>>(rows: T[], limit: number, keyCol: string): { rows: T[]; next_cursor: string | null } {
  if (rows.length <= limit) return { rows, next_cursor: null };
  const kept = rows.slice(0, limit);
  return { rows: kept, next_cursor: String(kept[kept.length - 1]![keyCol]) };
}

/** A user-typed search word for LIKE: capped (D1 refuses patterns over 50 bytes) and wildcards escaped. */
export function likeTerm(q: string): string | null {
  const t = [...q.trim().toLowerCase()].slice(0, 20).join('').replace(/[\\%_]/g, (c) => `\\${c}`);
  return t ? `%${t}%` : null;
}

export const parseJsonObject = (s: string | null | undefined): Record<string, unknown> => {
  try {
    const v: unknown = JSON.parse(s ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const bool = (v: string | null): boolean => v === '1' || v === 'true';

export function metaUpsert(db: D1Database, code: string, value: string): D1PreparedStatement {
  return db
    .prepare("INSERT INTO meta (meta_code, value_text) VALUES (?, ?) ON CONFLICT (meta_code) DO UPDATE SET value_text = excluded.value_text, modified_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')")
    .bind(code, value);
}

export async function metaGet(db: D1Database, code: string): Promise<string | null> {
  const r = await db.prepare('SELECT value_text FROM meta WHERE meta_code = ?').bind(code).first<{ value_text: string | null }>();
  return r?.value_text ?? null;
}

/**
 * Queue a cache purge by tag in the caller's batch (the same job the content modules write). The site Worker puts
 * `form:<uuid>` on pages that hold a form and `media:<uuid>` on pages that show an image, so editing either clears them.
 */
export function purgeJobStmt(db: D1Database, siteKey: number | null, tags: string[], actor: string): D1PreparedStatement {
  return db
    .prepare('INSERT INTO purge_job (purge_job_uuid, site_key, cache_tags_json, created_by) VALUES (?, ?, ?, ?)')
    .bind(uuidv7(), siteKey, JSON.stringify([...new Set(tags)]), actor);
}
