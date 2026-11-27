// Shareable preview links (AUTH.md): random token, only its SHA-256 stored, 72 h expiry, revocable.
// The plain token is returned once, here; the site Worker verifies it with verifyPreviewToken (auth/preview.ts).

import { z } from 'zod';
import { auditStmt, readBody } from '../../data.ts';
import { PREVIEW_TTL_HOURS, randomToken, sha256Hex } from '../../auth/preview.ts';
import { isUuid, loadItem } from './model.ts';
import { audit, batch, humanOnly, jsonError, mod, newUuid, ok, type ContentDeps } from './util.ts';

const createBody = z.strictObject({ ttl_hours: z.number().int().min(1).max(PREVIEW_TTL_HOURS).optional() }).default({});

export function previewModule(deps: ContentDeps = {}) {
  return mod(
    'content',
    async (c, segs) => {
      const [uuid, kind, tokenUuid] = segs;
      if (!isUuid(uuid)) return null;
      const m = c.req.method;
      if (kind === 'preview-links' && segs.length === 2 && m === 'GET') {
        const row = await loadItem(c.db, uuid);
        if (!row) return jsonError(404, 'not found');
        const now = c.now().toISOString();
        const rows = (await c.db.prepare('SELECT preview_token_uuid AS uuid, created_by, created_at_utc AS created_at, expires_at_utc AS expires_at, revoked_at_utc AS revoked_at FROM preview_token WHERE content_item_key = ? ORDER BY preview_token_key DESC LIMIT 50').bind(row.content_item_key).all<{ uuid: string; created_by: string; created_at: string; expires_at: string; revoked_at: string | null }>()).results;
        return ok({ links: rows.map((r) => ({ ...r, status: r.revoked_at ? 'revoked' : r.expires_at <= now ? 'expired' : 'active' })) });
      }
      if (kind !== 'preview-link') return null;
      const denied = humanOnly(c);
      if (denied) return denied;

      if (segs.length === 2 && m === 'POST') {
        const raw = await c.req.text();
        const body = await readBody(new Request('https://x.invalid/', { method: 'POST', body: raw || '{}' }), createBody);
        if (body instanceof Response) return body;
        const row = await loadItem(c.db, uuid);
        if (!row) return jsonError(404, 'not found');
        if (row.deleted_at_utc !== null) return jsonError(409, 'in_trash');
        const now = c.now();
        const token = randomToken(32);
        const id = newUuid(c);
        const expires = new Date(now.getTime() + (body.ttl_hours ?? PREVIEW_TTL_HOURS) * 3_600_000).toISOString();
        const site = await c.db.prepare('SELECT host_primary FROM site_catalog WHERE site_key = ?').bind(row.site_key).first<{ host_primary: string }>();
        const res = await batch(c.db, [
          c.db.prepare('INSERT INTO preview_token (preview_token_uuid, token_sha256, content_item_key, created_by, created_at_utc, expires_at_utc) VALUES (?, ?, ?, ?, ?, ?)').bind(id, await sha256Hex(token), row.content_item_key, c.actor, now.toISOString(), expires),
          audit(c, 'content.preview_link', 'content_item', uuid, { link: id, expires }),
        ]);
        if (res instanceof Response) return res;
        // The token appears only in this response. The site Worker serves it at /preview/<token> (noindex).
        return ok({ uuid: id, token, expires_at: expires, url: `https://${site?.host_primary ?? ''}/preview/${token}` }, 201);
      }
      if (segs.length === 3 && m === 'DELETE' && isUuid(tokenUuid)) {
        const row = await loadItem(c.db, uuid);
        if (!row) return jsonError(404, 'not found');
        const live = await c.db.prepare('SELECT 1 AS x FROM preview_token WHERE preview_token_uuid = ? AND content_item_key = ? AND revoked_at_utc IS NULL').bind(tokenUuid, row.content_item_key).first();
        if (!live) return jsonError(404, 'unknown_link');
        const res = await batch(c.db, [c.db.prepare('UPDATE preview_token SET revoked_at_utc = ? WHERE preview_token_uuid = ? AND revoked_at_utc IS NULL').bind(c.now().toISOString(), tokenUuid), auditStmt(c.db, c.actor, 'content.preview_revoke', 'content_item', uuid, { link: tokenUuid })]);
        if (res instanceof Response) return res;
        return ok({ revoked: true });
      }
      return null;
    },
    deps,
  );
}
