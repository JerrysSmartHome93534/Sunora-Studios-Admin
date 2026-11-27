// Redirects (site_redirect): list, add a manual one, remove (mark inactive, never delete), and 404 suggestions.
// Automatic 301s come from the content_item_path_redirect trigger when a published path changes.

import { z } from 'zod';
import { readBody, updateRow } from '../../data.ts';
import { isUuid } from './model.ts';
import { queryVersion } from './taxonomy.ts';
import { audit, batch, humanOnly, jsonError, mod, newUuid, ok, purgeStmt, requireSite, siteTags, type ContentDeps, type Ctx, type SiteRow } from './util.ts';

const fromPath = z.string().min(1).max(500).regex(/^\/[^\s?#]*$/, 'invalid_from_path');
const target = z.string().min(1).max(2000).refine((t) => (/^\/[^\s\\]*$/.test(t) && !t.startsWith('//')) || /^https:\/\/[^\s]+$/.test(t), 'invalid_target');
const createBody = z.strictObject({ site: z.string(), from_path: fromPath, to: target, http_status: z.union([z.literal(301), z.literal(302), z.literal(307), z.literal(308)]).default(301) });

interface RedirectRow {
  site_redirect_uuid: string;
  from_path: string;
  to_path_or_url: string;
  http_status: number;
  source_code: string;
  modified_by: string;
  row_version: number;
  created_at_utc: string;
  deleted_at_utc: string | null;
}
const shape = (r: RedirectRow) => ({ uuid: r.site_redirect_uuid, from_path: r.from_path, to: r.to_path_or_url, http_status: r.http_status, source: r.source_code, modified_by: r.modified_by, row_version: r.row_version, created_at: r.created_at_utc, active: r.deleted_at_utc === null, removed_at: r.deleted_at_utc });

/** Edit distance, for "did you mean" suggestions. */
export function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length]!;
}

const lastSegment = (p: string): string => p.split('/').filter(Boolean).pop() ?? '';

export function redirectsModule(deps: ContentDeps = {}) {
  return mod(
    'redirects',
    async (c, segs) => {
      const m = c.req.method;
      if (segs.length === 0 && m === 'GET') {
        const site = await requireSite(c, c.url.searchParams.get('site'));
        if (site instanceof Response) return site;
        const inactive = c.url.searchParams.get('inactive') === '1';
        const rows = (await c.db.prepare(`SELECT * FROM site_redirect WHERE site_key = ? ${inactive ? '' : 'AND deleted_at_utc IS NULL'} ORDER BY site_redirect_key DESC LIMIT 500`).bind(site.site_key).all<RedirectRow>()).results;
        return ok({ redirects: rows.map(shape) });
      }
      if (segs.length === 1 && segs[0] === '404-suggestions' && m === 'GET') return suggestions(c);
      const denied = m === 'GET' ? null : humanOnly(c);
      if (denied) return denied;

      if (segs.length === 0 && m === 'POST') {
        const b = await readBody(c.req, createBody);
        if (b instanceof Response) return b;
        const site = await requireSite(c, b.site);
        if (site instanceof Response) return site;
        if (b.from_path === b.to) return jsonError(422, 'redirect_to_itself');
        const live = await c.db.prepare('SELECT 1 AS x FROM content_item WHERE site_key = ? AND path = ? AND deleted_at_utc IS NULL').bind(site.site_key, b.from_path).first();
        if (live) return jsonError(409, 'path_in_use');
        if (await c.db.prepare('SELECT 1 AS x FROM site_redirect WHERE site_key = ? AND from_path = ? AND deleted_at_utc IS NULL').bind(site.site_key, b.from_path).first()) return jsonError(409, 'redirect_exists');
        // One hop only: a chain is a slow and fragile redirect.
        const chain = await c.db.prepare('SELECT 1 AS x FROM site_redirect WHERE site_key = ? AND deleted_at_utc IS NULL AND (from_path = ? OR to_path_or_url = ?)').bind(site.site_key, b.to, b.from_path).first();
        if (chain) return jsonError(409, 'redirect_chain');
        const uuid = newUuid(c);
        const res = await batch(c.db, [
          c.db.prepare("INSERT INTO site_redirect (site_redirect_uuid, site_key, from_path, to_path_or_url, http_status, source_code, modified_by) VALUES (?, ?, ?, ?, ?, 'manual', ?)").bind(uuid, site.site_key, b.from_path, b.to, b.http_status, c.actor),
          audit(c, 'redirect.create', 'site_redirect', uuid, { from: b.from_path, to: b.to }),
          purgeStmt(c, site.site_key, siteTags(site.site_code)),
        ]);
        if (res instanceof Response) return res;
        return ok({ redirect: shape((await c.db.prepare('SELECT * FROM site_redirect WHERE site_redirect_uuid = ?').bind(uuid).first<RedirectRow>())!) }, 201);
      }

      const [uuid] = segs;
      if (segs.length === 1 && isUuid(uuid) && m === 'DELETE') {
        const row = await c.db.prepare('SELECT r.*, s.site_code FROM site_redirect r JOIN site_catalog s ON s.site_key = r.site_key WHERE r.site_redirect_uuid = ? AND r.deleted_at_utc IS NULL').bind(uuid).first<RedirectRow & { site_key: number; site_code: string }>();
        if (!row) return jsonError(404, 'not found');
        const v = queryVersion(c);
        if (v === null) return jsonError(422, 'row_version_required');
        const res = await batch(c.db, [
          updateRow(c.db, 'site_redirect', 'site_redirect_uuid', uuid, v, { deleted_at_utc: c.now().toISOString() }, c.actor),
          audit(c, 'redirect.remove', 'site_redirect', uuid, { from: row.from_path }),
          purgeStmt(c, row.site_key, siteTags(row.site_code)),
        ]);
        if (res instanceof Response) return res;
        return ok({ removed: true });
      }
      return null;
    },
    deps,
  );
}

/** Missed paths (from the injected source: Analytics Engine in production) with the closest live page, when there is one. */
async function suggestions(c: Ctx): Promise<Response> {
  const site = await requireSite(c, c.url.searchParams.get('site'));
  if (site instanceof Response) return site;
  const limit = Math.min(100, Math.max(1, Number(c.url.searchParams.get('limit') ?? 25) || 25));
  const source = c.deps.notFoundSource;
  if (!source) return ok({ source: 'unavailable', suggestions: [] });
  const misses = await source({ site_code: site.site_code, host_primary: site.host_primary }, limit, c.env);
  return ok({ source: 'analytics', suggestions: await suggest(c, site, misses) });
}

export async function suggest(c: Ctx, site: SiteRow, misses: { path: string; hits: number }[]) {
  const pages = (await c.db.prepare("SELECT content_item_uuid AS uuid, title, path FROM content_item WHERE site_key = ? AND status_code = 'published' AND deleted_at_utc IS NULL LIMIT 2000").bind(site.site_key).all<{ uuid: string; title: string; path: string }>()).results;
  const redirected = new Set((await c.db.prepare('SELECT from_path FROM site_redirect WHERE site_key = ? AND deleted_at_utc IS NULL').bind(site.site_key).all<{ from_path: string }>()).results.map((r) => r.from_path));
  const live = new Set(pages.map((p) => p.path));
  const out = [];
  for (const miss of misses) {
    const path = miss.path.split(/[?#]/)[0]!.toLowerCase();
    const normal = path.endsWith('/') ? path : `${path}/`;
    if (redirected.has(path) || redirected.has(normal) || live.has(normal)) continue;
    const seg = lastSegment(path);
    let best: { uuid: string; title: string; path: string; score: number } | null = null;
    for (const p of pages) {
      const other = lastSegment(p.path);
      const score = seg && other ? 1 - distance(seg, other) / Math.max(seg.length, other.length) : 0;
      if (score >= 0.6 && (!best || score > best.score)) best = { ...p, score: Math.round(score * 100) / 100 };
    }
    out.push({ path: miss.path, hits: miss.hits, suggestion: best });
  }
  return out;
}
