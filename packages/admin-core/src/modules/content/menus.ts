// Menus per site and locale ('header', 'footer', extras). Entries point at a content item by uuid (a move never breaks
// them) or at an external https URL. Every page carries the `menu:<code>` cache tag, so a menu edit purges that tag.

import { kindSpec } from '@tpl/core/kinds';
import { z } from 'zod';
import { readBody, updateRow } from '../../data.ts';
import { isUuid } from './model.ts';
import { queryVersion } from './taxonomy.ts';
import { audit, batch, hasLocale, humanOnly, jsonError, mod, newUuid, ok, purgeStmt, requireSite, type ContentDeps, type Ctx } from './util.ts';

const MAX_DEPTH = 3;
const version = z.number().int().min(1);
const externalUrl = z.string().max(2000).refine((u) => /^(https:\/\/[^\s]+|mailto:[^\s]+)$/.test(u), 'url_must_be_https_or_mailto');

const menuCreate = z.strictObject({ site: z.string(), locale: z.string(), menu_code: z.string().regex(/^[a-z0-9_]{1,40}$/), display: z.string().max(100).default('') });
const menuUpdate = z.strictObject({ row_version: version, display: z.string().max(100) });
const itemCreate = z
  .strictObject({
    label: z.string().max(200).default(''),
    content_uuid: z.string().optional(),
    external_url: externalUrl.optional(),
    is_new_tab: z.boolean().default(false),
    parent_uuid: z.string().nullable().default(null),
    before_uuid: z.string().nullable().default(null),
  })
  .refine((v) => (v.content_uuid === undefined) !== (v.external_url === undefined), 'content_uuid_or_external_url');
const itemUpdate = z.strictObject({ row_version: version, label: z.string().max(200).optional(), is_new_tab: z.boolean().optional(), content_uuid: z.string().optional(), external_url: externalUrl.optional() });
const reorderBody = z.strictObject({ order: z.array(z.strictObject({ uuid: z.string(), parent_uuid: z.string().nullable() })).min(1).max(200) });

interface MenuRow {
  menu_key: number;
  menu_uuid: string;
  site_key: number;
  site_code: string;
  locale_code: string;
  menu_code: string;
  display: string;
  row_version: number;
}
interface ItemRow {
  menu_item_key: number;
  menu_item_uuid: string;
  parent_uuid: string | null;
  sort_order: number;
  label: string;
  content_item_uuid: string | null;
  external_url: string | null;
  is_new_tab: number;
  row_version: number;
  content_title: string | null;
  content_path: string | null;
  content_status: string | null;
}

const MENU_SELECT = 'SELECT m.*, s.site_code FROM menu m JOIN site_catalog s ON s.site_key = m.site_key';
const itemsOf = async (c: Ctx, menuKey: number): Promise<ItemRow[]> =>
  (
    await c.db
      .prepare(
        `SELECT mi.menu_item_key, mi.menu_item_uuid, p.menu_item_uuid AS parent_uuid, mi.sort_order, mi.label, mi.content_item_uuid, mi.external_url, mi.is_new_tab, mi.row_version,
           ci.title AS content_title, ci.path AS content_path, ci.status_code AS content_status
         FROM menu_item mi LEFT JOIN menu_item p ON p.menu_item_key = mi.parent_menu_item_key LEFT JOIN content_item ci ON ci.content_item_uuid = mi.content_item_uuid
         WHERE mi.menu_key = ? AND mi.deleted_at_utc IS NULL ORDER BY mi.sort_order, mi.menu_item_key`,
      )
      .bind(menuKey)
      .all<ItemRow>()
  ).results;
const shapeItem = (r: ItemRow) => ({ uuid: r.menu_item_uuid, parent_uuid: r.parent_uuid, sort_order: r.sort_order, label: r.label, content_uuid: r.content_item_uuid, content_title: r.content_title, content_path: r.content_path, content_status: r.content_status, external_url: r.external_url, is_new_tab: r.is_new_tab === 1, row_version: r.row_version });
const menuTag = (m: MenuRow) => [`menu:${m.menu_code}`];

/** The content item an entry may point at: live, menu-allowed kind, same site and locale as the menu. */
async function checkTarget(c: Ctx, menu: MenuRow, contentUuid: string): Promise<Response | null> {
  if (!isUuid(contentUuid)) return jsonError(422, 'invalid_content');
  const t = await c.db.prepare('SELECT site_key, locale_code, content_kind_code, deleted_at_utc FROM content_item WHERE content_item_uuid = ?').bind(contentUuid).first<{ site_key: number; locale_code: string; content_kind_code: string; deleted_at_utc: string | null }>();
  if (!t || t.deleted_at_utc !== null) return jsonError(422, 'invalid_content');
  if (t.site_key !== menu.site_key || t.locale_code !== menu.locale_code) return jsonError(422, 'content_other_site_or_locale');
  if (!kindSpec(t.content_kind_code)?.menu) return jsonError(422, 'kind_not_menu_allowed');
  return null;
}

export function menusModule(deps: ContentDeps = {}) {
  return mod(
    'menus',
    async (c, segs) => {
      const m = c.req.method;
      if (segs.length === 0 && m === 'GET') {
        const site = await requireSite(c, c.url.searchParams.get('site'));
        if (site instanceof Response) return site;
        const locale = c.url.searchParams.get('locale');
        const rows = (await c.db.prepare(`${MENU_SELECT} WHERE m.site_key = ? AND m.deleted_at_utc IS NULL AND (? IS NULL OR m.locale_code = ?) ORDER BY m.locale_code, m.menu_code`).bind(site.site_key, locale, locale).all<MenuRow>()).results;
        const menus = [];
        for (const r of rows) menus.push({ uuid: r.menu_uuid, locale: r.locale_code, menu_code: r.menu_code, display: r.display, row_version: r.row_version, items: (await itemsOf(c, r.menu_key)).map(shapeItem) });
        return ok({ menus });
      }
      const denied = m === 'GET' ? null : humanOnly(c);
      if (denied) return denied;

      if (segs.length === 0 && m === 'POST') {
        const b = await readBody(c.req, menuCreate);
        if (b instanceof Response) return b;
        const site = await requireSite(c, b.site);
        if (site instanceof Response) return site;
        if (!(await hasLocale(c.db, site.site_key, b.locale))) return jsonError(422, 'unknown_locale');
        if (await c.db.prepare('SELECT 1 AS x FROM menu WHERE site_key = ? AND locale_code = ? AND menu_code = ? AND deleted_at_utc IS NULL').bind(site.site_key, b.locale, b.menu_code).first()) return jsonError(409, 'menu_exists');
        const uuid = newUuid(c);
        const res = await batch(c.db, [c.db.prepare('INSERT INTO menu (menu_uuid, site_key, locale_code, menu_code, display, modified_by) VALUES (?, ?, ?, ?, ?, ?)').bind(uuid, site.site_key, b.locale, b.menu_code, b.display, c.actor), audit(c, 'menu.create', 'menu', uuid, { code: b.menu_code })]);
        if (res instanceof Response) return res;
        return ok({ menu: { uuid, locale: b.locale, menu_code: b.menu_code, display: b.display, row_version: 1, items: [] } }, 201);
      }

      const [uuid, sub, itemUuid] = segs;
      if (!isUuid(uuid)) return null;
      const menu = await c.db.prepare(`${MENU_SELECT} WHERE m.menu_uuid = ? AND m.deleted_at_utc IS NULL`).bind(uuid).first<MenuRow>();
      if (!menu) return jsonError(404, 'not found');

      if (segs.length === 1) {
        if (m === 'PATCH') {
          const b = await readBody(c.req, menuUpdate);
          if (b instanceof Response) return b;
          const res = await batch(c.db, [updateRow(c.db, 'menu', 'menu_uuid', uuid, b.row_version, { display: b.display }, c.actor), audit(c, 'menu.update', 'menu', uuid, {}), purgeStmt(c, menu.site_key, menuTag(menu))]);
          if (res instanceof Response) return res;
          return ok({ changed: true, row_version: b.row_version + 1 });
        }
        if (m === 'DELETE') {
          const v = queryVersion(c);
          if (v === null) return jsonError(422, 'row_version_required');
          const res = await batch(c.db, [updateRow(c.db, 'menu', 'menu_uuid', uuid, v, { deleted_at_utc: c.now().toISOString() }, c.actor), audit(c, 'menu.delete', 'menu', uuid, {}), purgeStmt(c, menu.site_key, menuTag(menu))]);
          if (res instanceof Response) return res;
          return ok({ deleted: true });
        }
        return null;
      }
      if (sub !== 'items') return null;

      if (segs.length === 2 && m === 'POST') return addItem(c, menu);
      if (segs.length === 3 && itemUuid === 'reorder' && m === 'POST') return reorder(c, menu);
      if (segs.length === 3 && isUuid(itemUuid)) {
        const item = (await itemsOf(c, menu.menu_key)).find((i) => i.menu_item_uuid === itemUuid);
        if (!item) return jsonError(404, 'not found');
        if (m === 'PATCH') {
          const b = await readBody(c.req, itemUpdate);
          if (b instanceof Response) return b;
          const set: Record<string, unknown> = {};
          if (b.label !== undefined) set.label = b.label;
          if (b.is_new_tab !== undefined) set.is_new_tab = b.is_new_tab;
          if (b.content_uuid !== undefined || b.external_url !== undefined) {
            if ((b.content_uuid === undefined) === (b.external_url === undefined)) return jsonError(422, 'content_uuid_or_external_url');
            if (b.content_uuid !== undefined) {
              const bad = await checkTarget(c, menu, b.content_uuid);
              if (bad) return bad;
            }
            // one UPDATE: the CHECK wants exactly one of the two set
            set.content_item_uuid = b.content_uuid ?? null;
            set.external_url = b.external_url ?? null;
          }
          if (!Object.keys(set).length) return ok({ changed: false });
          const res = await batch(c.db, [updateRow(c.db, 'menu_item', 'menu_item_uuid', itemUuid, b.row_version, set, c.actor), audit(c, 'menu.item_update', 'menu_item', itemUuid, { menu: uuid }), purgeStmt(c, menu.site_key, menuTag(menu))]);
          if (res instanceof Response) return res;
          return ok({ changed: true, row_version: b.row_version + 1 });
        }
        if (m === 'DELETE') {
          const v = queryVersion(c);
          if (v === null) return jsonError(422, 'row_version_required');
          const kids = (await itemsOf(c, menu.menu_key)).filter((i) => i.parent_uuid === itemUuid);
          const res = await batch(c.db, [
            ...kids.map((k) => updateRow(c.db, 'menu_item', 'menu_item_uuid', k.menu_item_uuid, k.row_version, { parent_menu_item_key: null }, c.actor)),
            updateRow(c.db, 'menu_item', 'menu_item_uuid', itemUuid, v, { deleted_at_utc: c.now().toISOString() }, c.actor),
            audit(c, 'menu.item_delete', 'menu_item', itemUuid, { menu: uuid }),
            purgeStmt(c, menu.site_key, menuTag(menu)),
          ]);
          if (res instanceof Response) return res;
          return ok({ deleted: true });
        }
      }
      return null;
    },
    deps,
  );
}

async function addItem(c: Ctx, menu: MenuRow): Promise<Response> {
  const b = await readBody(c.req, itemCreate);
  if (b instanceof Response) return b;
  if (b.content_uuid !== undefined) {
    const bad = await checkTarget(c, menu, b.content_uuid);
    if (bad) return bad;
  }
  const items = await itemsOf(c, menu.menu_key);
  let parentKey: number | null = null;
  if (b.parent_uuid) {
    const p = items.find((i) => i.menu_item_uuid === b.parent_uuid);
    if (!p) return jsonError(422, 'invalid_parent');
    if (depth(items, p.menu_item_uuid) + 1 >= MAX_DEPTH) return jsonError(422, 'menu_too_deep');
    parentKey = p.menu_item_key;
  }
  const sibs = items.filter((i) => i.parent_uuid === b.parent_uuid);
  let sort = sibs.length ? sibs[sibs.length - 1]!.sort_order + 1 : 1;
  if (b.before_uuid) {
    const i = sibs.findIndex((s) => s.menu_item_uuid === b.before_uuid);
    if (i < 0) return jsonError(422, 'unknown_sibling');
    sort = i === 0 ? sibs[0]!.sort_order - 1 : (sibs[i - 1]!.sort_order + sibs[i]!.sort_order) / 2;
  }
  const uuid = newUuid(c);
  const res = await batch(c.db, [
    c.db.prepare('INSERT INTO menu_item (menu_item_uuid, menu_key, parent_menu_item_key, sort_order, label, content_item_uuid, external_url, is_new_tab, modified_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(uuid, menu.menu_key, parentKey, sort, b.label, b.content_uuid ?? null, b.external_url ?? null, b.is_new_tab ? 1 : 0, c.actor),
    audit(c, 'menu.item_add', 'menu_item', uuid, { menu: menu.menu_uuid }),
    purgeStmt(c, menu.site_key, menuTag(menu)),
  ]);
  if (res instanceof Response) return res;
  return ok({ item: { uuid, parent_uuid: b.parent_uuid, sort_order: sort, label: b.label, content_uuid: b.content_uuid ?? null, external_url: b.external_url ?? null, is_new_tab: b.is_new_tab, row_version: 1 } }, 201);
}

const depth = (items: { menu_item_uuid: string; parent_uuid: string | null }[], uuid: string): number => {
  let d = 0;
  let cur = items.find((i) => i.menu_item_uuid === uuid);
  while (cur?.parent_uuid && d < 20) {
    d++;
    cur = items.find((i) => i.menu_item_uuid === cur!.parent_uuid);
  }
  return d;
};

/** The whole new order of (some of) the menu: each entry's parent, and position = its index among the listed entries. */
async function reorder(c: Ctx, menu: MenuRow): Promise<Response> {
  const b = await readBody(c.req, reorderBody);
  if (b instanceof Response) return b;
  const items = await itemsOf(c, menu.menu_key);
  const byUuid = new Map(items.map((i) => [i.menu_item_uuid, i]));
  const seen = new Set<string>();
  for (const o of b.order) {
    if (!byUuid.has(o.uuid) || seen.has(o.uuid)) return jsonError(422, 'unknown_item');
    seen.add(o.uuid);
    if (o.parent_uuid !== null && !byUuid.has(o.parent_uuid)) return jsonError(422, 'invalid_parent');
    if (o.parent_uuid === o.uuid) return jsonError(422, 'parent_cycle');
  }
  const parentOf = new Map(items.map((i) => [i.menu_item_uuid, i.parent_uuid]));
  for (const o of b.order) parentOf.set(o.uuid, o.parent_uuid);
  for (const o of b.order) {
    let cur: string | null = o.uuid;
    for (let d = 0; cur !== null; d++) {
      if (d >= MAX_DEPTH) return jsonError(422, d > 20 ? 'parent_cycle' : 'menu_too_deep');
      cur = parentOf.get(cur) ?? null;
      if (cur === o.uuid) return jsonError(422, 'parent_cycle');
    }
  }
  const stmts = b.order.map((o, n) => {
    const it = byUuid.get(o.uuid)!;
    return updateRow(c.db, 'menu_item', 'menu_item_uuid', o.uuid, it.row_version, { sort_order: n + 1, parent_menu_item_key: o.parent_uuid === null ? null : byUuid.get(o.parent_uuid)!.menu_item_key }, c.actor);
  });
  const res = await batch(c.db, [...stmts, audit(c, 'menu.reorder', 'menu', menu.menu_uuid, { items: b.order.length }), purgeStmt(c, menu.site_key, menuTag(menu))]);
  if (res instanceof Response) return res;
  return ok({ reordered: b.order.length });
}
