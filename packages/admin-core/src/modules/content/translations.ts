// Translations (CONTENT_MODEL.md section 4): create a draft copy in another locale (same translation_uuid) and report
// per-locale status: missing, draft, published, or outdated (the default-locale version was published after this one).

import { walkBlocks } from '@tpl/core/blocks';
import { z } from 'zod';
import { readBody } from '../../data.ts';
import { freeSlug, insertStmts, itemView } from './items.ts';
import { buildPath, checkRefs, effectiveData, extraOf, isUuid, ITEM_SELECT, itemLinks, loadItem, localePrefix, pathTaken, scopeOf, siteLocales, type ItemRow } from './model.ts';
import { audit, batch, hasLocale, jsonError, json, mod, newUuid, ok, type ContentDeps, type Ctx } from './util.ts';

export type TranslationStatus = 'missing' | 'draft' | 'published' | 'outdated';

const createBody = z.strictObject({ locale: z.string().min(2).max(35) });

export function translationStatus(member: Pick<ItemRow, 'status_code' | 'published_at_utc'> | null, defaultMember: Pick<ItemRow, 'status_code' | 'published_at_utc'> | null, isDefault: boolean): TranslationStatus {
  if (!member) return 'missing';
  if (member.status_code !== 'published') return 'draft';
  if (!isDefault && defaultMember?.status_code === 'published' && defaultMember.published_at_utc && member.published_at_utc && defaultMember.published_at_utc > member.published_at_utc) return 'outdated';
  return 'published';
}

async function members(c: Ctx, translationUuid: string): Promise<ItemRow[]> {
  return (await c.db.prepare(`${ITEM_SELECT} WHERE i.translation_uuid = ? AND i.deleted_at_utc IS NULL ORDER BY i.locale_code`).bind(translationUuid).all<ItemRow>()).results;
}

export function translationsModule(deps: ContentDeps = {}) {
  return mod(
    'content',
    async (c, segs) => {
      const [uuid, kind] = segs;
      if (segs.length !== 2 || kind !== 'translations' || !isUuid(uuid)) return null;
      const row = await loadItem(c.db, uuid);
      if (!row) return jsonError(404, 'not found');
      if (c.req.method === 'GET') {
        const locales = await siteLocales(c.db, row.site_key);
        const group = await members(c, row.translation_uuid);
        const def = group.find((m) => locales.find((l) => l.locale_code === m.locale_code)?.is_default === 1) ?? null;
        return ok({
          translation_uuid: row.translation_uuid,
          locales: locales.map((l) => {
            const m = group.find((g) => g.locale_code === l.locale_code) ?? null;
            return { locale: l.locale_code, is_default: l.is_default === 1, status: translationStatus(m, def, l.is_default === 1), uuid: m?.content_item_uuid ?? null, title: m?.title ?? null, path: m?.path ?? null, published_at: m?.published_at_utc ?? null };
          }),
        });
      }
      if (c.req.method === 'POST') return create(c, row);
      return null;
    },
    deps,
  );
}

async function create(c: Ctx, row: ItemRow): Promise<Response> {
  const body = await readBody(c.req, createBody);
  if (body instanceof Response) return body;
  if (row.deleted_at_utc !== null) return jsonError(409, 'in_trash');
  if (!(await hasLocale(c.db, row.site_key, body.locale))) return jsonError(422, 'unknown_locale');
  const group = await members(c, row.translation_uuid);
  if (group.some((m) => m.locale_code === body.locale)) return jsonError(409, 'translation_exists');
  const locales = await siteLocales(c.db, row.site_key);
  // Copy from the default-locale member when there is one, else from the item the editor chose.
  const source = group.find((m) => locales.find((l) => l.locale_code === m.locale_code)?.is_default === 1) ?? row;
  const kind = source.content_kind_code;
  const prefix = localePrefix(locales, body.locale);

  // The parent's translation, when it exists; otherwise the copy sits at the top of the tree and the response says so.
  let parent: ItemRow | null = null;
  let parentMissing = false;
  if (source.parent_content_item_key !== null) {
    const sp = await c.db.prepare('SELECT translation_uuid FROM content_item WHERE content_item_key = ?').bind(source.parent_content_item_key).first<{ translation_uuid: string }>();
    parent = sp ? await c.db.prepare(`${ITEM_SELECT} WHERE i.translation_uuid = ? AND i.locale_code = ? AND i.deleted_at_utc IS NULL`).bind(sp.translation_uuid, body.locale).first<ItemRow>() : null;
    parentMissing = parent === null;
  }

  const links = await itemLinks(c.db, source.content_item_key);
  const data = { ...effectiveData(source, links), tag_uuids: [] as string[] }; // tags are per locale
  data.blocks = structuredClone(data.blocks);
  // A snippet is per locale too: point at the target locale's member of the same translation group when there is one.
  const wanted = new Set<string>();
  walkBlocks(data.blocks, (b) => {
    if (b.type === 'snippet') wanted.add(b.snippet_uuid);
  });
  if (wanted.size) {
    const map = new Map<string, string>();
    for (const sn of wanted) {
      const t = await c.db.prepare('SELECT t.snippet_uuid AS u FROM snippet s JOIN snippet t ON t.translation_uuid = s.translation_uuid AND t.locale_code = ? AND t.deleted_at_utc IS NULL WHERE s.snippet_uuid = ?').bind(body.locale, sn).first<{ u: string }>();
      if (t) map.set(sn, t.u);
    }
    walkBlocks(data.blocks, (b) => {
      if (b.type === 'snippet' && map.has(b.snippet_uuid)) b.snippet_uuid = map.get(b.snippet_uuid)!;
    });
  }

  const colPrefix = source.collection_prefix;
  let path = buildPath(kind, prefix, parent?.path ?? null, data.slug, colPrefix);
  if (kind !== 'home' && (await pathTaken(c.db, source.site_key, path, null))) {
    const free = await freeSlug(c.db, { siteKey: source.site_key, kind, prefix, parentPath: parent?.path ?? null, collectionPrefix: colPrefix }, data.slug);
    if (!free) return jsonError(409, 'path_taken');
    data.slug = free;
    path = buildPath(kind, prefix, parent?.path ?? null, free, colPrefix);
  }
  const issues = await checkRefs(c.db, scopeOf(source, body.locale), kind, data);
  if (issues.length) return json({ ok: false, error: 'invalid', issues }, { status: 422 });

  const uuid = newUuid(c);
  const res = await batch(c.db, [
    ...insertStmts(c, { uuid, siteKey: source.site_key, siteCode: source.site_code, locale: body.locale, translationUuid: source.translation_uuid, kind, parentUuid: parent?.content_item_uuid ?? null, sortOrder: source.sort_order, path, data, collectionKey: source.collection_key, manualPosition: source.manual_position, extra: extraOf(source) }),
    audit(c, 'content.translate', 'content_item', uuid, { from: source.content_item_uuid, locale: body.locale }),
  ]);
  if (res instanceof Response) return res;
  return ok({ parent_missing: parentMissing, item: await itemView(c, (await loadItem(c.db, uuid))!) }, 201);
}
