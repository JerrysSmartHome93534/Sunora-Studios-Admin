// Site settings for content (site_setting rows): name, default SEO, share image, social links, and the code-injection
// allow-list. Script ORIGINS only: bare https origins, and header/footer scripts that must be https URLs on one of them.
// Inline scripts are never accepted (AUTH.md). Human-only: MCP never reaches settings.

import { z } from 'zod';
import { readBody, updateRow } from '../../data.ts';
import { UUID_RE, parseJson } from './model.ts';
import { audit, batch, humanOnly, json, jsonError, mod, ok, purgeStmt, requireSite, type ContentDeps, type Ctx } from './util.ts';

export const MAX_ORIGINS = 20;
export const MAX_SCRIPTS = 20;

/** A bare https origin: scheme, host (and port). No path, no wildcard, no userinfo (matches the database trigger). */
export const ORIGIN_RE = /^https:\/\/[a-z0-9][a-z0-9.-]*(:\d{1,5})?$/;

const origin = z.string().max(200).transform((s) => s.trim().toLowerCase()).pipe(z.string().regex(ORIGIN_RE, 'script_origin_must_be_bare_https_origin'));
const scriptUrl = z.string().max(2000);

const social = z.strictObject({ network: z.string().min(1).max(40), url: z.string().max(2000).refine((u) => /^https:\/\/[^\s]+$/.test(u), 'url_must_be_https') });

/** Value schema per setting code. Anything not listed is refused. */
const VALUE: Record<string, z.ZodType> = {
  site_name: z.string().max(200),
  seo_title_pattern: z.string().max(100).refine((s) => s.includes('%s'), 'pattern_needs_%s'),
  seo_description: z.string().max(1000),
  share_media_uuid: z.string().regex(UUID_RE).nullable(),
  social_links: z.array(social).max(20),
  code_injection_script_origins: z.array(origin).max(MAX_ORIGINS),
  header_scripts: z.array(scriptUrl).max(MAX_SCRIPTS),
  footer_scripts: z.array(scriptUrl).max(MAX_SCRIPTS),
};

const patch = z.strictObject({
  site: z.string(),
  updates: z.array(z.strictObject({ code: z.string(), value: z.unknown(), row_version: z.number().int().min(1) })).min(1).max(8),
});

/** True when `u` is an https URL (no userinfo) whose origin is on the list and which has a path. */
export function scriptAllowed(u: string, origins: readonly string[]): boolean {
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return false; // not a URL: an inline script, or junk
  }
  if (url.protocol !== 'https:' || url.username || url.password || u !== u.trim()) return false;
  return origins.some((o) => u.startsWith(`${o}/`) && url.origin === o);
}

interface SettingRow {
  site_setting_key: number;
  setting_code: string;
  value_json: string;
  row_version: number;
}

export function settingsModule(deps: ContentDeps = {}) {
  return mod(
    'site-settings',
    async (c, segs) => {
      if (segs.length) return null;
      if (c.req.method === 'GET') {
        const site = await requireSite(c, c.url.searchParams.get('site'));
        if (site instanceof Response) return site;
        const rows = (await c.db.prepare('SELECT site_setting_key, setting_code, value_json, row_version FROM site_setting WHERE site_key = ? ORDER BY setting_code').bind(site.site_key).all<SettingRow>()).results;
        return ok({ site: site.site_code, settings: Object.fromEntries(rows.map((r) => [r.setting_code, { value: parseJson(r.value_json, null), row_version: r.row_version }])) });
      }
      if (c.req.method === 'PATCH') return save(c);
      return null;
    },
    deps,
  );
}

async function save(c: Ctx): Promise<Response> {
  const denied = humanOnly(c);
  if (denied) return denied;
  const body = await readBody(c.req, patch);
  if (body instanceof Response) return body;
  const site = await requireSite(c, body.site);
  if (site instanceof Response) return site;
  const rows = (await c.db.prepare('SELECT site_setting_key, setting_code, value_json, row_version FROM site_setting WHERE site_key = ?').bind(site.site_key).all<SettingRow>()).results;
  const byCode = new Map(rows.map((r) => [r.setting_code, r]));

  const issues: { path: string; message: string }[] = [];
  const clean = new Map<string, { value: unknown; row_version: number }>();
  for (const [i, u] of body.updates.entries()) {
    const schema = VALUE[u.code];
    if (!schema || !byCode.has(u.code)) {
      issues.push({ path: `updates.${i}.code`, message: 'unknown_setting' });
      continue;
    }
    if (clean.has(u.code)) {
      issues.push({ path: `updates.${i}.code`, message: 'duplicate_setting' });
      continue;
    }
    const r = schema.safeParse(u.value);
    if (!r.success) r.error.issues.forEach((x) => issues.push({ path: `updates.${i}.value${x.path.length ? `.${x.path.join('.')}` : ''}`, message: x.message }));
    else clean.set(u.code, { value: r.data, row_version: u.row_version });
  }
  if (issues.length) return json({ ok: false, error: 'invalid', issues }, { status: 422 });

  // Scripts must sit on an allowed origin, judged against the origins as they will be after this request.
  const finalOf = <T>(code: string): T => (clean.get(code)?.value ?? parseJson(byCode.get(code)!.value_json, [])) as T;
  const origins = finalOf<string[]>('code_injection_script_origins');
  for (const code of ['header_scripts', 'footer_scripts']) {
    if (!clean.has(code) && !clean.has('code_injection_script_origins')) continue;
    for (const [n, u] of finalOf<string[]>(code).entries()) {
      if (!scriptAllowed(u, origins)) issues.push({ path: `${code}.${n}`, message: /^https:\/\//.test(u) ? 'script_origin_not_allowed' : 'script_must_be_https_url' });
    }
  }
  if (issues.length) return json({ ok: false, error: 'invalid', issues }, { status: 422 });

  if (clean.has('share_media_uuid') && clean.get('share_media_uuid')!.value !== null) {
    const m = await c.db.prepare('SELECT 1 AS x FROM media WHERE media_uuid = ? AND deleted_at_utc IS NULL').bind(clean.get('share_media_uuid')!.value).first();
    if (!m) return jsonError(422, 'unknown_media');
  }

  // Origins first: the database trigger checks scripts against the stored origins at the time of each statement.
  const order = [...clean.keys()].sort((a, b) => Number(a === 'header_scripts' || a === 'footer_scripts') - Number(b === 'header_scripts' || b === 'footer_scripts'));
  const stmts = order.map((code) => updateRow(c.db, 'site_setting', 'site_setting_key', String(byCode.get(code)!.site_setting_key), clean.get(code)!.row_version, { value_json: JSON.stringify(clean.get(code)!.value) }, c.actor));
  stmts.push(audit(c, 'settings.update', 'site_setting', null, { site: site.site_code, codes: order }));
  stmts.push(purgeStmt(c, site.site_key, ['settings', `site:${site.site_code}`]));
  const res = await batch(c.db, stmts);
  if (res instanceof Response) return res;
  return ok({ updated: order });
}
