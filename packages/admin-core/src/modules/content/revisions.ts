// Revisions (content_item_log): list, get, compare (field-level plus text diff), revert (a new draft from an old revision),
// and the live-versus-pending diff the editor must view before publishing a Claude draft.

import { blocksText, type Block } from '@tpl/core/blocks';
import { plainText } from '@tpl/core/sanitize';
import { diffLines, diffWords } from 'diff';
import { z } from 'zod';
import { paging, readBody } from '../../data.ts';
import { itemView, saveStmts } from './items.ts';
import { fieldsFor } from '@tpl/core/kinds';
import { applyPatch, canon, effectiveData, extraOf, isUuid, itemLinks, liveData, loadItem, parseJson, type DataPatch, type ItemData, type ItemRow } from './model.ts';
import { batch, json, jsonError, mod, ok, type ContentDeps, type Ctx } from './util.ts';

export interface Part {
  added?: true;
  removed?: true;
  value: string;
}
export interface FieldChange {
  field: string;
  type: 'text' | 'blocks' | 'value';
  before: unknown;
  after: unknown;
  parts?: Part[];
}

const toParts = (p: { added?: boolean; removed?: boolean; value: string }[]): Part[] => p.map((x) => (x.added ? { added: true as const, value: x.value } : x.removed ? { removed: true as const, value: x.value } : { value: x.value }));

/** One readable line per block, so a block-level change shows as a line change. */
export function blockLines(blocks: readonly Block[]): string {
  return blocks
    .map((b) => {
      switch (b.type) {
        case 'rich_text':
          return `[rich_text] ${plainText(b.html)}`;
        case 'heading':
          return `[heading h${b.level}] ${b.text}`;
        case 'image':
          return `[image] ${b.media_uuid} ${b.alt ?? ''} ${b.caption ?? ''}`.trim();
        case 'gallery':
          return `[gallery ${b.layout}] ${b.media_uuids.join(' ')}`;
        case 'quote':
          return `[quote] ${b.text} - ${b.source} ${b.outlet}`.trim();
        case 'embed':
          return `[embed ${b.provider}] ${b.url}`;
        case 'button':
          return `[button] ${b.label} -> ${b.url}`;
        case 'columns':
          return `[columns ${b.columns.length}] ${b.columns.map((c) => blocksText(c.blocks).replace(/\n/g, ' / ')).join(' | ')}`;
        case 'form':
          return `[form] ${b.form_uuid}`;
        case 'snippet':
          return `[snippet] ${b.snippet_uuid}`;
        case 'code':
          return `[code ${b.language}] ${b.code.replace(/\n/g, ' ⏎ ')}`;
        case 'divider':
          return '[divider]';
      }
    })
    .join('\n');
}

/** Field-level differences between two data objects (any keys), with a text diff for strings and a line diff for bodies. */
export function compareData(a: Record<string, unknown>, b: Record<string, unknown>): FieldChange[] {
  const flat = (d: Record<string, unknown>): Map<string, unknown> => {
    const m = new Map<string, unknown>();
    for (const [k, v] of Object.entries(d)) {
      if (k === 'fields' && v && typeof v === 'object') for (const [fk, fv] of Object.entries(v as Record<string, unknown>)) m.set(`fields.${fk}`, fv);
      else m.set(k, v);
    }
    return m;
  };
  const fa = flat(a);
  const fb = flat(b);
  const out: FieldChange[] = [];
  for (const key of new Set([...fa.keys(), ...fb.keys()])) {
    const x = fa.get(key);
    const y = fb.get(key);
    if (canon(x) === canon(y)) continue;
    if (key === 'blocks') {
      const bx = blockLines((x as Block[]) ?? []);
      const by = blockLines((y as Block[]) ?? []);
      out.push({ field: key, type: 'blocks', before: x ?? [], after: y ?? [], parts: toParts(diffLines(bx, by)) });
    } else if ((typeof x === 'string' || x === undefined || x === null) && (typeof y === 'string' || y === undefined || y === null)) {
      out.push({ field: key, type: 'text', before: x ?? null, after: y ?? null, parts: toParts(diffWords(plainTextIf(x), plainTextIf(y))) });
    } else out.push({ field: key, type: 'value', before: x ?? null, after: y ?? null });
  }
  return out;
}
const plainTextIf = (v: unknown): string => (typeof v === 'string' ? (v.includes('<') ? plainText(v) : v) : '');

interface Snapshot extends Record<string, unknown> {
  kind: string;
  draft: Partial<ItemData> | null;
}

/** The editable data a snapshot represents: live columns with any pending draft laid over them. Tags and authors are not in snapshots. */
export function snapshotData(s: Snapshot): Omit<ItemData, 'tag_uuids' | 'author_uuids'> {
  const live = {
    title: String(s.title ?? ''),
    slug: String(s.slug ?? ''),
    summary: String(s.summary ?? ''),
    fields: (s.fields as Record<string, unknown>) ?? {},
    blocks: (s.blocks as Block[]) ?? [],
    seo_title: String(s.seo_title ?? ''),
    seo_description: String(s.seo_description ?? ''),
    canonical_url: (s.canonical_url as string | null) ?? null,
    share_media_uuid: (s.share_media_uuid as string | null) ?? null,
    is_noindex: s.is_noindex === 1,
    is_featured: s.is_featured === 1,
  };
  const d = s.draft ?? {};
  return { ...live, ...Object.fromEntries(Object.entries(d).filter(([k]) => k !== 'tag_uuids' && k !== 'author_uuids')) } as Omit<ItemData, 'tag_uuids' | 'author_uuids'>;
}

interface LogRow {
  row_version: number;
  action_code: string;
  status_code: string;
  modified_by: string;
  created_at_utc: string;
  snapshot_json: string;
}

const revisionOf = async (c: Ctx, key: number, version: number) =>
  c.db.prepare('SELECT row_version, action_code, status_code, modified_by, created_at_utc, snapshot_json FROM content_item_log WHERE content_item_key = ? AND row_version = ?').bind(key, version).first<LogRow>();

const meta = (r: LogRow) => ({ version: r.row_version, action: r.action_code, status: r.status_code, modified_by: r.modified_by, at: r.created_at_utc });

const revertBody = z.strictObject({ row_version: z.number().int().min(1) });
const versionOf = (s: string | undefined | null): number | null => (s && /^\d{1,9}$/.test(s) && Number(s) > 0 ? Number(s) : null);

export function revisionsModule(deps: ContentDeps = {}) {
  return mod(
    'content',
    async (c, segs) => {
      const [uuid, kind, which, action] = segs;
      if (!isUuid(uuid) || (kind !== 'revisions' && kind !== 'diff')) return null;
      const row = await loadItem(c.db, uuid);
      if (!row) return jsonError(404, 'not found');
      const m = c.req.method;

      if (kind === 'diff' && segs.length === 2 && m === 'GET') {
        // Live versus what Publish would make live (the assistant-draft review screen).
        const links = await itemLinks(c.db, row.content_item_key);
        const live = (row.status_code === 'published' ? liveData(row, links) : {}) as Record<string, unknown>;
        const changes = compareData(live, effectiveData(row, links) as unknown as Record<string, unknown>);
        return ok({ uuid, assistant_touched: row.assistant_touched === 1, has_pending_draft: row.draft_json !== null, changes });
      }
      if (kind !== 'revisions') return null;

      if (segs.length === 2 && m === 'GET') {
        const { limit, cursor } = paging(c.url);
        const rows = (
          await c.db
            .prepare(`SELECT content_item_log_key AS k, row_version, action_code, status_code, modified_by, created_at_utc, '' AS snapshot_json FROM content_item_log WHERE content_item_key = ? ${cursor !== null ? 'AND content_item_log_key < ?' : ''} ORDER BY content_item_log_key DESC LIMIT ?`)
            .bind(...[row.content_item_key, ...(cursor !== null ? [cursor] : []), limit + 1])
            .all<LogRow & { k: number }>()
        ).results;
        const page = rows.slice(0, limit);
        return ok({ revisions: page.map(meta), next_cursor: rows.length > limit ? String(page[page.length - 1]!.k) : null });
      }
      if (which === 'compare' && segs.length === 3 && m === 'GET') {
        const a = versionOf(c.url.searchParams.get('a'));
        const b = versionOf(c.url.searchParams.get('b'));
        if (!a || !b) return jsonError(422, 'versions_required');
        const [ra, rb] = await Promise.all([revisionOf(c, row.content_item_key, a), revisionOf(c, row.content_item_key, b)]);
        if (!ra || !rb) return jsonError(404, 'unknown_revision');
        const da = snapshotData(parseJson<Snapshot>(ra.snapshot_json, {} as Snapshot));
        const db = snapshotData(parseJson<Snapshot>(rb.snapshot_json, {} as Snapshot));
        return ok({ a: meta(ra), b: meta(rb), changes: compareData(da, db) });
      }
      const version = versionOf(which);
      if (version === null) return null;
      if (segs.length === 3 && m === 'GET') {
        const r = await revisionOf(c, row.content_item_key, version);
        return r ? ok({ revision: { ...meta(r), snapshot: parseJson(r.snapshot_json, {}) } }) : jsonError(404, 'unknown_revision');
      }
      if (segs.length === 4 && action === 'revert' && m === 'POST') return revert(c, row, version);
      return null;
    },
    deps,
  );
}

/** Kinds before migration 0012 (now entries) and their field names that moved to the collection field menu. */
const LEGACY_KINDS = new Set(['post', 'portfolio_piece', 'event']);
const LEGACY_FIELDS: Record<string, string> = { cover_media: 'cover_image', project_url: 'external_url', ticket_url: 'external_url', starts_at: 'event_date', ends_at: 'event_end', address: 'location' };

async function revert(c: Ctx, row: ItemRow, version: number): Promise<Response> {
  const body = await readBody(c.req, revertBody);
  if (body instanceof Response) return body;
  if (row.deleted_at_utc !== null) return jsonError(409, 'in_trash');
  if (row.row_version !== body.row_version) return jsonError(409, 'stale_row_version');
  const r = await revisionOf(c, row.content_item_key, version);
  if (!r) return jsonError(404, 'unknown_revision');
  const snap = parseJson<Snapshot>(r.snapshot_json, {} as Snapshot);
  if (snap.kind !== row.content_kind_code && !(row.content_kind_code === 'entry' && LEGACY_KINDS.has(snap.kind))) return jsonError(409, 'kind_mismatch');
  const links = await itemLinks(c.db, row.content_item_key);
  const current = effectiveData(row, links);
  const old = snapshotData(snap);
  if (LEGACY_KINDS.has(snap.kind)) old.fields = Object.fromEntries(Object.entries(old.fields ?? {}).map(([k, v]) => [LEGACY_FIELDS[k] ?? k, k === 'starts_at' || k === 'ends_at' ? String(v).slice(0, 10) : v]));
  // The old revision replaces fields wholesale; tags and authors stay as they are now (snapshots do not hold them).
  // Fields the item's kind or collection no longer has (renamed in 0012, or dropped from the config) are left out.
  const allowed = new Set(fieldsFor(row.content_kind_code, extraOf(row)).map((f) => f.code));
  const patch: DataPatch = { ...old, blocks: old.blocks, fields: Object.fromEntries(Object.entries(old.fields ?? {}).filter(([k]) => allowed.has(k))) };
  const applied = applyPatch(row.content_kind_code, { ...current, fields: {} }, patch, extraOf(row));
  if (!applied.ok) return json422(applied.issues);
  if (canon(applied.data) === canon(current)) return ok({ changed: false, item: await itemView(c, row) });
  const stmts = await saveStmts(c, row, links, current, applied.data, row.row_version, 'content.revert');
  if (stmts instanceof Response) return stmts;
  const res = await batch(c.db, [...stmts]);
  if (res instanceof Response) return res;
  return ok({ changed: true, reverted_from: version, item: await itemView(c, (await loadItem(c.db, row.content_item_uuid))!) });
}

const json422 = (issues: { path: string; message: string }[]): Response => json({ ok: false, error: 'invalid', issues }, { status: 422 });
