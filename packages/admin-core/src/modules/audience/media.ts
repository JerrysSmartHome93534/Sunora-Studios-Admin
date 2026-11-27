/**
 * Media library: images (browser-made variants, validated against the shared plan) and documents in R2.
 * Keys: `<media_uuid>/v<n>/<variant>.<ext>`. Replace writes v<n+1> and keeps v<n> until `pruneUnusedVersions` finds
 * nothing referencing it (media_usage). Images never pass through a Worker for resizing: the Worker validates and stores.
 *   GET  /api/media?q&kind&trashed&limit&cursor        POST /api/media (multipart: meta, original, <variant codes> | file)
 *   GET  /api/media/:uuid    PATCH /api/media/:uuid    POST /api/media/:uuid/replace (multipart)
 *   GET  /api/media/:uuid/usage    POST /api/media/:uuid/trash | /restore   body {row_version}
 */
import { z } from 'zod';
import { uuidv7 } from '@tpl/core/ids';
import { nowIso } from '@tpl/core/time';
import {
  MEDIA_DOCUMENT_MAX_BYTES,
  MEDIA_DOCUMENT_TYPES,
  MEDIA_MAX_DIMENSION_PX,
  MEDIA_ORIGINAL_MAX_BYTES,
  MEDIA_ORIGINAL_TYPES,
  MEDIA_VARIANT_MAX_BYTES,
  isPdf,
  sniffImageType,
  variantKey,
  variantPlan,
  type VariantPlan,
} from '@tpl/core/media-variants';
import { auditStmt, json, paging, readBody, route, runBatch, updateRow } from '../../data.ts';
import type { AdminModule } from '../../modules.ts';
import type { AudienceEnv } from './env.ts';
import { bad, likeTerm, methodNotAllowed, needActor, parseJsonObject, pageOf, purgeJobStmt, UUID_RE } from './util.ts';

const LOCALE = /^[a-z][a-z]*(-[A-Za-z0-9]+)*$/;
const textMap = z.record(z.string().regex(LOCALE), z.string().max(1000));
const focal = z.number().min(0).max(1);
const dim = z.number().int().min(1).max(MEDIA_MAX_DIMENSION_PX);
const declaredVariants = z.array(z.object({ code: z.string(), width_px: dim, height_px: dim }).strict()).max(8);

const imageMeta = z
  .object({ width_px: dim, height_px: dim, alt: textMap, caption: textMap.optional(), credit: z.string().max(200).optional(), focal_x: focal.optional(), focal_y: focal.optional(), variants: declaredVariants })
  .strict();
const documentMeta = z.object({ kind: z.literal('document'), caption: textMap.optional(), credit: z.string().max(200).optional() }).strict();
const replaceImageMeta = z.object({ row_version: z.number().int().min(1), width_px: dim, height_px: dim, variants: declaredVariants }).strict();
const replaceDocumentMeta = z.object({ row_version: z.number().int().min(1), kind: z.literal('document') }).strict();
const patchBody = z
  .object({ row_version: z.number().int().min(1), alt: textMap.optional(), caption: textMap.optional(), credit: z.string().max(200).optional(), focal_x: focal.optional(), focal_y: focal.optional() })
  .strict();
const versionBody = z.object({ row_version: z.number().int().min(1) }).strict();

interface StoredVariant {
  code: string;
  width_px: number | null;
  height_px: number | null;
  mime_type: string;
  size_bytes: number;
}
interface Put {
  key: string;
  file: Blob;
  type: string;
}
interface Upload {
  isDocument: boolean;
  mime: string;
  filename: string;
  size: number;
  width: number | null;
  height: number | null;
  variants: StoredVariant[];
  puts: (version: number, uuid: string) => Put[];
}

const fileOf = (v: unknown): File | null => (v !== null && v !== undefined && typeof v !== 'string' ? (v as File) : null);
const head = async (f: Blob): Promise<Uint8Array> => new Uint8Array(await f.slice(0, 16).arrayBuffer());
const jsonMeta = (form: FormData): unknown | Response => {
  const raw = form.get('meta');
  if (typeof raw !== 'string') return bad(400, 'meta_required');
  try {
    return JSON.parse(raw);
  } catch {
    return bad(400, 'invalid_json');
  }
};

/** Check the declared variants against the plan, then every file's size and magic bytes. Returns the validated upload or a Response. */
async function readImageUpload(form: FormData, meta: { width_px: number; height_px: number; variants: { code: string; width_px: number; height_px: number }[] }): Promise<Upload | Response> {
  const plan = variantPlan(meta.width_px, meta.height_px);
  const want = plan.map((p) => p.code).sort().join();
  if (meta.variants.map((v) => v.code).sort().join() !== want) return bad(422, 'variant_plan_mismatch', { expected: plan });
  for (const p of plan) {
    const d = meta.variants.find((v) => v.code === p.code)!;
    if (d.width_px !== p.width_px || d.height_px !== p.height_px) return bad(422, 'variant_size_mismatch', { code: p.code, expected: { width_px: p.width_px, height_px: p.height_px } });
  }
  const sent = [...new Set(form.keys())].filter((k) => k !== 'meta').sort();
  if (sent.join() !== ['original', ...plan.map((p) => p.code)].sort().join()) return bad(422, 'variant_files_mismatch', { expected: ['original', ...plan.map((p) => p.code)] });

  const original = fileOf(form.get('original'));
  if (!original || original.size < 1 || original.size > MEDIA_ORIGINAL_MAX_BYTES) return bad(422, 'original_size', { max_bytes: MEDIA_ORIGINAL_MAX_BYTES });
  const type = sniffImageType(await head(original));
  if (!type || !(MEDIA_ORIGINAL_TYPES as readonly string[]).includes(type)) return bad(422, 'original_type', { allowed: MEDIA_ORIGINAL_TYPES });

  const files = new Map<string, { plan: VariantPlan; file: File }>();
  for (const p of plan) {
    const f = fileOf(form.get(p.code));
    if (!f || f.size < 1 || f.size > MEDIA_VARIANT_MAX_BYTES) return bad(422, 'variant_size', { code: p.code, max_bytes: MEDIA_VARIANT_MAX_BYTES });
    if (sniffImageType(await head(f)) !== p.content_type) return bad(422, 'variant_type', { code: p.code, expected: p.content_type });
    files.set(p.code, { plan: p, file: f });
  }
  const variants: StoredVariant[] = [
    { code: 'original', width_px: meta.width_px, height_px: meta.height_px, mime_type: type, size_bytes: original.size },
    ...plan.map((p) => ({ code: p.code, width_px: p.width_px, height_px: p.height_px, mime_type: p.content_type, size_bytes: files.get(p.code)!.file.size })),
  ];
  return {
    isDocument: false,
    mime: type,
    filename: original.name.slice(0, 255),
    size: original.size,
    width: meta.width_px,
    height: meta.height_px,
    variants,
    puts: (version, uuid) => [
      { key: variantKey(uuid, version, 'original', type), file: original, type },
      ...plan.map((p) => ({ key: variantKey(uuid, version, p.code, p.content_type), file: files.get(p.code)!.file, type: p.content_type })),
    ],
  };
}

async function readDocumentUpload(form: FormData): Promise<Upload | Response> {
  const sent = [...new Set(form.keys())].filter((k) => k !== 'meta');
  if (sent.join() !== 'file') return bad(422, 'variant_files_mismatch', { expected: ['file'] });
  const file = fileOf(form.get('file'));
  if (!file || file.size < 1 || file.size > MEDIA_DOCUMENT_MAX_BYTES) return bad(422, 'document_size', { max_bytes: MEDIA_DOCUMENT_MAX_BYTES });
  const ext = MEDIA_DOCUMENT_TYPES[file.type];
  if (!ext) return bad(422, 'document_type', { allowed: Object.keys(MEDIA_DOCUMENT_TYPES) });
  if (!file.name.toLowerCase().endsWith(`.${ext}`)) return bad(422, 'document_extension', { expected: ext });
  if (file.type === 'application/pdf' && !isPdf(await head(file))) return bad(422, 'document_content');
  return {
    isDocument: true,
    mime: file.type,
    filename: file.name.slice(0, 255),
    size: file.size,
    width: null,
    height: null,
    variants: [],
    puts: (version, uuid) => [{ key: variantKey(uuid, version, 'file', file.type), file, type: file.type }],
  };
}

async function knownLocales(db: D1Database): Promise<Set<string>> {
  const r = await db.prepare('SELECT DISTINCT locale_code FROM site_locale').all<{ locale_code: string }>();
  return new Set(r.results.map((x) => x.locale_code));
}

/** Alt is required for images: at least one non-empty entry, and only locales some site uses. */
async function altProblem(db: D1Database, alt: Record<string, string>): Promise<Response | null> {
  if (!Object.values(alt).some((t) => t.trim() !== '')) return bad(422, 'alt_required');
  const known = await knownLocales(db);
  const unknown = Object.keys(alt).filter((l) => !known.has(l));
  return unknown.length ? bad(422, 'unknown_locale', { locales: unknown }) : null;
}

async function putAll(env: AudienceEnv, puts: Put[]): Promise<string[] | Response> {
  const written: string[] = [];
  try {
    for (const p of puts) {
      await env.MEDIA.put(p.key, p.file, { httpMetadata: { contentType: p.type } });
      written.push(p.key);
    }
    return written;
  } catch {
    await env.MEDIA.delete(written).catch(() => undefined);
    return bad(502, 'storage_failed');
  }
}

/** Run the batch; whatever goes wrong (a 4xx Response or a thrown error), the objects written for it are removed. */
async function batchOrClean(env: AudienceEnv, stmts: D1PreparedStatement[], written: string[]): Promise<Response | null> {
  try {
    const r = await runBatch(env.DB, stmts);
    if (!(r instanceof Response)) return null;
    await env.MEDIA.delete(written).catch(() => undefined);
    return r;
  } catch (e) {
    await env.MEDIA.delete(written).catch(() => undefined);
    throw e;
  }
}

type MediaRow = {
  media_uuid: string;
  current_version: number;
  r2_key_prefix: string;
  is_document: number;
  mime_type: string;
  original_filename: string;
  size_bytes: number;
  width_px: number | null;
  height_px: number | null;
  alt_json: string;
  caption_json: string;
  credit: string;
  focal_x: number;
  focal_y: number;
  variants_json: string;
  row_version: number;
  created_at_utc: string;
  modified_at_utc: string;
  deleted_at_utc: string | null;
};
const COLS = 'media_key, media_uuid, current_version, r2_key_prefix, is_document, mime_type, original_filename, size_bytes, width_px, height_px, alt_json, caption_json, credit, focal_x, focal_y, variants_json, row_version, created_at_utc, modified_at_utc, deleted_at_utc';

function shape(r: MediaRow & { media_key?: number }) {
  const { alt_json, caption_json, variants_json, is_document, media_key: _k, ...rest } = r;
  return { ...rest, kind: is_document ? 'document' : 'image', alt: parseJsonObject(alt_json), caption: parseJsonObject(caption_json), variants: JSON.parse(variants_json) as StoredVariant[] };
}

async function find(db: D1Database, uuid: string): Promise<(MediaRow & { media_key: number }) | null> {
  return db.prepare(`SELECT ${COLS} FROM media WHERE media_uuid = ?`).bind(uuid).first<MediaRow & { media_key: number }>();
}

/** Live pages that reference the media (for where-used and the trash guard). */
async function usageOf(db: D1Database, mediaKey: number) {
  const r = await db
    .prepare(
      `SELECT c.content_item_uuid AS uuid, c.title, c.path, c.content_kind_code AS kind, col.collection_code AS collection, c.locale_code AS locale, s.site_code AS site, u.version_number
         FROM media_usage u JOIN content_item c ON c.content_item_key = u.content_item_key JOIN site_catalog s ON s.site_key = c.site_key LEFT JOIN collection col ON col.collection_key = c.collection_key
        WHERE u.media_key = ? AND c.deleted_at_utc IS NULL ORDER BY c.path LIMIT 200`,
    )
    .bind(mediaKey)
    .all<{ uuid: string; title: string; path: string; kind: string; collection: string | null; locale: string; site: string; version_number: number }>();
  return r.results;
}

async function list(req: Request, env: AudienceEnv): Promise<Response> {
  const url = new URL(req.url);
  const { limit, cursor } = paging(url);
  const where = [url.searchParams.get('trashed') === '1' ? 'deleted_at_utc IS NOT NULL' : 'deleted_at_utc IS NULL'];
  const binds: unknown[] = [];
  const kind = url.searchParams.get('kind');
  if (kind === 'image' || kind === 'document') where.push(`is_document = ${kind === 'document' ? 1 : 0}`);
  else if (kind) return bad(422, 'invalid_kind');
  const q = likeTerm(url.searchParams.get('q') ?? '');
  if (q) {
    where.push("(lower(original_filename) LIKE ? ESCAPE '\\' OR lower(alt_json) LIKE ? ESCAPE '\\' OR lower(credit) LIKE ? ESCAPE '\\')");
    binds.push(q, q, q);
  }
  if (cursor !== null) (where.push('media_key < ?'), binds.push(cursor));
  const r = await env.DB.prepare(`SELECT ${COLS} FROM media WHERE ${where.join(' AND ')} ORDER BY media_key DESC LIMIT ?`).bind(...binds, limit + 1).all<MediaRow & { media_key: number }>();
  const page = pageOf(r.results, limit, 'media_key');
  return json({ ok: true, items: page.rows.map(shape), next_cursor: page.next_cursor });
}

async function upload(req: Request, env: AudienceEnv, actor: string): Promise<Response> {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return bad(400, 'invalid_multipart');
  }
  const raw = jsonMeta(form);
  if (raw instanceof Response) return raw;
  const isDoc = typeof raw === 'object' && raw !== null && (raw as { kind?: unknown }).kind === 'document';
  const parsed = isDoc ? documentMeta.safeParse(raw) : imageMeta.safeParse(raw);
  if (!parsed.success) return json({ ok: false, error: 'invalid', issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }, { status: 422 });
  const meta = parsed.data as z.infer<typeof imageMeta> & z.infer<typeof documentMeta>;
  if (!isDoc) {
    const p = await altProblem(env.DB, meta.alt);
    if (p) return p;
  }
  const up = isDoc ? await readDocumentUpload(form) : await readImageUpload(form, meta);
  if (up instanceof Response) return up;

  const uuid = uuidv7();
  const written = await putAll(env, up.puts(1, uuid));
  if (written instanceof Response) return written;
  const insert = env.DB
    .prepare(
      `INSERT INTO media (media_uuid, is_document, mime_type, original_filename, size_bytes, width_px, height_px, alt_json, caption_json, credit, focal_x, focal_y, variants_json, modified_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(uuid, up.isDocument ? 1 : 0, up.mime, up.filename, up.size, up.width, up.height, JSON.stringify(isDoc ? {} : meta.alt), JSON.stringify(meta.caption ?? {}), meta.credit ?? '', meta.focal_x ?? 0.5, meta.focal_y ?? 0.5, JSON.stringify(up.variants), actor);
  const failed = await batchOrClean(env, [insert, auditStmt(env.DB, actor, 'media.upload', 'media', uuid, { kind: up.isDocument ? 'document' : 'image', size_bytes: up.size })], written);
  if (failed) return failed;
  return json({ ok: true, item: shape((await find(env.DB, uuid))!) }, { status: 201 });
}

async function replace(req: Request, env: AudienceEnv, actor: string, uuid: string): Promise<Response> {
  const row = await find(env.DB, uuid);
  if (!row) return bad(404, 'not_found');
  if (row.deleted_at_utc) return bad(409, 'trashed');
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return bad(400, 'invalid_multipart');
  }
  const raw = jsonMeta(form);
  if (raw instanceof Response) return raw;
  const parsed = (row.is_document ? replaceDocumentMeta : replaceImageMeta).safeParse(raw);
  if (!parsed.success) return json({ ok: false, error: 'invalid', issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }, { status: 422 });
  const meta = parsed.data as z.infer<typeof replaceImageMeta>;
  if (meta.row_version !== row.row_version) return bad(409, 'stale_row_version');
  const up = row.is_document ? await readDocumentUpload(form) : await readImageUpload(form, meta);
  if (up instanceof Response) return up;
  const next = row.current_version + 1;
  const written = await putAll(env, up.puts(next, uuid));
  if (written instanceof Response) return written;
  const failed = await batchOrClean(env, [
    updateRow(env.DB, 'media', 'media_uuid', uuid, meta.row_version, { current_version: next, mime_type: up.mime, original_filename: up.filename, size_bytes: up.size, width_px: up.width, height_px: up.height, variants_json: up.variants }, actor),
    auditStmt(env.DB, actor, 'media.replace', 'media', uuid, { from_version: row.current_version, to_version: next }),
    purgeJobStmt(env.DB, null, [`media:${uuid}`], actor),
  ], written);
  if (failed) return failed;
  return json({ ok: true, item: shape((await find(env.DB, uuid))!) });
}

async function patch(req: Request, env: AudienceEnv, actor: string, uuid: string): Promise<Response> {
  const body = await readBody(req, patchBody);
  if (body instanceof Response) return body;
  const row = await find(env.DB, uuid);
  if (!row) return bad(404, 'not_found');
  const set: Record<string, unknown> = {};
  if (body.alt !== undefined) {
    if (!row.is_document) {
      const p = await altProblem(env.DB, body.alt);
      if (p) return p;
    }
    set.alt_json = body.alt;
  }
  if (body.caption !== undefined) set.caption_json = body.caption;
  if (body.credit !== undefined) set.credit = body.credit;
  if (body.focal_x !== undefined) set.focal_x = body.focal_x;
  if (body.focal_y !== undefined) set.focal_y = body.focal_y;
  if (!Object.keys(set).length) return bad(422, 'nothing_to_update');
  const r = await runBatch(env.DB, [updateRow(env.DB, 'media', 'media_uuid', uuid, body.row_version, set, actor), auditStmt(env.DB, actor, 'media.update', 'media', uuid, { fields: Object.keys(set) }), purgeJobStmt(env.DB, null, [`media:${uuid}`], actor)]);
  if (r instanceof Response) return r;
  return json({ ok: true, item: shape((await find(env.DB, uuid))!) });
}

async function trash(req: Request, env: AudienceEnv, actor: string, uuid: string, restore: boolean): Promise<Response> {
  const body = await readBody(req, versionBody);
  if (body instanceof Response) return body;
  const row = await find(env.DB, uuid);
  if (!row) return bad(404, 'not_found');
  if (!restore) {
    const pages = await usageOf(env.DB, row.media_key);
    if (pages.length) return bad(409, 'in_use', { pages });
  }
  const r = await runBatch(env.DB, [
    updateRow(env.DB, 'media', 'media_uuid', uuid, body.row_version, { deleted_at_utc: restore ? null : nowIso() }, actor),
    auditStmt(env.DB, actor, restore ? 'media.restore' : 'media.trash', 'media', uuid),
  ]);
  if (r instanceof Response) return r;
  return json({ ok: true, item: shape((await find(env.DB, uuid))!) });
}

const VARIANT_CODE = /^(original|file|share|[0-9]{2,5})$/;

/** Serve one stored object through the admin Worker (no media host locally). Private cache; documents download, never render. */
async function serveFile(url: URL, env: AudienceEnv, uuid: string, code: string): Promise<Response> {
  if (!VARIANT_CODE.test(code)) return bad(404, 'not_found');
  const row = await find(env.DB, uuid);
  if (!row) return bad(404, 'not_found');
  const vParam = url.searchParams.get('v');
  const version = vParam === null ? row.current_version : Number(vParam);
  if (!Number.isInteger(version) || version < 1 || version > row.current_version) return bad(404, 'not_found');
  const stored = await env.DB
    .prepare('SELECT mime_type FROM media_version WHERE media_key = ? AND version_number = ? AND removed_at_utc IS NULL')
    .bind(row.media_key, version)
    .first<{ mime_type: string }>();
  if (!stored) return bad(404, 'not_found');
  // `mime_type` of a version is the original's (or the document's); derived variants are always webp, share is jpeg.
  const mime = code === 'share' ? 'image/jpeg' : /^[0-9]+$/.test(code) ? 'image/webp' : stored.mime_type;
  let key: string;
  try {
    key = variantKey(uuid, version, code, mime);
  } catch {
    return bad(404, 'not_found');
  }
  const obj = await env.MEDIA.get(key);
  if (!obj) return bad(404, 'not_found');
  const type = obj.httpMetadata?.contentType ?? mime;
  const headers = new Headers({ 'content-type': type, 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff', 'content-length': String(obj.size) });
  if (row.is_document) headers.set('content-disposition', `attachment; filename="${row.original_filename.replace(/[^\w.-]+/g, '_')}"`);
  return new Response(obj.body, { headers });
}

export const mediaModule: AdminModule = async (req, rawEnv, _ctx, actorIn) => {
  const env = rawEnv as AudienceEnv;
  const seg = route(new URL(req.url).pathname, 'media');
  if (!seg) return null;
  const who = needActor(actorIn);
  if (who instanceof Response) return who;
  const [uuid, sub] = seg;
  const m = req.method;
  if (seg.length === 0) return m === 'GET' ? list(req, env) : m === 'POST' ? upload(req, env, who) : methodNotAllowed();
  if (uuid && UUID_RE.test(uuid) && sub === 'file' && seg.length === 3) return m === 'GET' ? serveFile(new URL(req.url), env, uuid, seg[2]!) : methodNotAllowed();
  if (!uuid || !UUID_RE.test(uuid) || seg.length > 2) return bad(404, 'not_found');
  if (!sub) {
    if (m === 'GET') {
      const row = await find(env.DB, uuid);
      if (!row) return bad(404, 'not_found');
      const versions = await env.DB.prepare('SELECT version_number, mime_type, size_bytes, created_at_utc, removed_at_utc FROM media_version WHERE media_key = ? ORDER BY version_number DESC').bind(row.media_key).all();
      return json({ ok: true, item: shape(row), versions: versions.results });
    }
    return m === 'PATCH' ? patch(req, env, who, uuid) : methodNotAllowed();
  }
  if (sub === 'usage' && m === 'GET') {
    const row = await find(env.DB, uuid);
    return row ? json({ ok: true, pages: await usageOf(env.DB, row.media_key) }) : bad(404, 'not_found');
  }
  if (m !== 'POST') return methodNotAllowed();
  if (sub === 'replace') return replace(req, env, who, uuid);
  if (sub === 'trash' || sub === 'restore') return trash(req, env, who, uuid, sub === 'restore');
  return bad(404, 'not_found');
};

/**
 * Job: delete the R2 objects of old versions nothing references any more, then stamp media_version.removed_at_utc.
 * A version is kept while media_usage points at it (version_number) and the current version is never touched.
 * Idempotent: objects are deleted before the row is stamped, so a failed stamp is simply retried next run.
 * `max` bounds the work per run (each pruned version is one D1 write batch). F1's cron registry should call this nightly.
 */
export async function pruneUnusedVersions(env: Pick<AudienceEnv, 'DB' | 'MEDIA'>, max = 50): Promise<{ pruned: number; kept: number }> {
  const old = await env.DB
    .prepare(
      `SELECT v.media_version_key, v.version_number, m.media_uuid,
              EXISTS (SELECT 1 FROM media_usage u JOIN content_item c ON c.content_item_key = u.content_item_key
                       WHERE u.media_key = v.media_key AND u.version_number = v.version_number) AS in_use
         FROM media_version v JOIN media m ON m.media_key = v.media_key
        WHERE v.removed_at_utc IS NULL AND v.version_number < m.current_version
        ORDER BY v.media_version_key LIMIT ?`,
    )
    .bind(max)
    .all<{ media_version_key: number; version_number: number; media_uuid: string; in_use: number }>();
  let pruned = 0;
  let kept = 0;
  for (const v of old.results) {
    if (v.in_use) {
      kept++;
      continue;
    }
    const prefix = `${v.media_uuid}/v${v.version_number}/`;
    for (;;) {
      const page = await env.MEDIA.list({ prefix, limit: 1000 });
      if (page.objects.length) await env.MEDIA.delete(page.objects.map((o) => o.key));
      if (!page.truncated) break;
    }
    await runBatch(env.DB, [
      env.DB.prepare("UPDATE media_version SET removed_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE media_version_key = ? AND removed_at_utc IS NULL").bind(v.media_version_key),
      auditStmt(env.DB, 'system:media-prune', 'media.prune_version', 'media', v.media_uuid, { version: v.version_number }),
    ]);
    pruned++;
  }
  return { pruned, kept };
}
