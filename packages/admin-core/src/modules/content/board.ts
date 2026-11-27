// Content board (EDITING.md): a kanban of ideas and posts. Idea, Drafting, Ready for review, Scheduled, Posting, Posted,
// Cancelled. A card may link to its draft. Claude may create, edit and move cards (MCP list_board / move_board_card);
// removing a card is human-only.

import { z } from 'zod';
import { isTestActor, readBody, updateRow } from '../../data.ts';
import { isUuid } from './model.ts';
import { queryVersion } from './taxonomy.ts';
import { audit, batch, humanOnly, jsonError, mod, newUuid, ok, siteByCode, type ContentDeps, type Ctx } from './util.ts';

export const STAGES = [
  { code: 'idea', label: 'Idea' },
  { code: 'drafting', label: 'Drafting' },
  { code: 'ready_for_review', label: 'Ready for review' },
  { code: 'scheduled', label: 'Scheduled' },
  { code: 'posting', label: 'Posting' },
  { code: 'posted', label: 'Posted' },
  { code: 'cancelled', label: 'Cancelled' },
] as const;
const stage = z.enum(STAGES.map((s) => s.code) as [string, ...string[]]);
const version = z.number().int().min(1);

const create = z.strictObject({
  title: z.string().trim().min(1).max(300),
  stage_code: stage.default('idea'),
  notes: z.string().max(5000).default(''),
  platform_code: z.string().max(40).nullable().default(null),
  due_at: z.iso.datetime().nullable().default(null),
  site: z.string().nullable().default(null),
  content_uuid: z.string().nullable().default(null),
});
const update = z.strictObject({
  row_version: version,
  title: z.string().trim().min(1).max(300).optional(),
  notes: z.string().max(5000).optional(),
  platform_code: z.string().max(40).nullable().optional(),
  due_at: z.iso.datetime().nullable().optional(),
  site: z.string().nullable().optional(),
});
const moveBody = z.strictObject({ row_version: version, stage_code: stage, before_uuid: z.string().nullable().optional() });
const linkBody = z.strictObject({ row_version: version, content_uuid: z.string().nullable() });

interface CardRow {
  board_card_key: number;
  board_card_uuid: string;
  site_code: string | null;
  stage_code: string;
  title: string;
  notes: string;
  platform_code: string | null;
  due_at_utc: string | null;
  sort_order: number;
  is_test: number;
  modified_by: string;
  row_version: number;
  content_uuid: string | null;
  content_title: string | null;
  content_status: string | null;
}
const SELECT = `SELECT b.board_card_key, b.board_card_uuid, s.site_code, b.stage_code, b.title, b.notes, b.platform_code, b.due_at_utc, b.sort_order, b.is_test, b.modified_by, b.row_version,
    i.content_item_uuid AS content_uuid, i.title AS content_title, i.status_code AS content_status
  FROM board_cards b LEFT JOIN site_catalog s ON s.site_key = b.site_key LEFT JOIN content_item i ON i.content_item_key = b.content_item_key`;
const shape = (r: CardRow) => ({
  uuid: r.board_card_uuid,
  site: r.site_code,
  stage: r.stage_code,
  title: r.title,
  notes: r.notes,
  platform: r.platform_code,
  due_at: r.due_at_utc,
  content: r.content_uuid ? { uuid: r.content_uuid, title: r.content_title, status: r.content_status } : null,
  sort_order: r.sort_order,
  is_test: r.is_test === 1,
  modified_by: r.modified_by,
  row_version: r.row_version,
});

const cardByUuid = (c: Ctx, uuid: string) => c.db.prepare(`${SELECT} WHERE b.board_card_uuid = ? AND b.deleted_at_utc IS NULL`).bind(uuid).first<CardRow>();

async function contentKey(c: Ctx, uuid: string | null): Promise<number | null | Response> {
  if (uuid === null) return null;
  if (!isUuid(uuid)) return jsonError(422, 'invalid_content');
  const r = await c.db.prepare('SELECT content_item_key FROM content_item WHERE content_item_uuid = ? AND deleted_at_utc IS NULL').bind(uuid).first<{ content_item_key: number }>();
  return r ? r.content_item_key : jsonError(422, 'invalid_content');
}

async function siteKeyOf(c: Ctx, code: string | null): Promise<number | null | Response> {
  if (code === null) return null;
  const s = await siteByCode(c.db, code);
  return s ? s.site_key : jsonError(404, 'unknown_site');
}

/** sort_order for a card dropped into `stage` before `beforeUuid` (or at the end). */
async function position(c: Ctx, stageCode: string, beforeUuid: string | null | undefined, self: number | null): Promise<number | Response> {
  const sibs = (await c.db.prepare('SELECT board_card_uuid AS uuid, sort_order FROM board_cards WHERE stage_code = ? AND deleted_at_utc IS NULL AND board_card_key IS NOT ? ORDER BY sort_order, board_card_key').bind(stageCode, self).all<{ uuid: string; sort_order: number }>()).results;
  if (beforeUuid) {
    const i = sibs.findIndex((s) => s.uuid === beforeUuid);
    if (i < 0) return jsonError(422, 'unknown_sibling');
    return i === 0 ? sibs[0]!.sort_order - 1 : (sibs[i - 1]!.sort_order + sibs[i]!.sort_order) / 2;
  }
  return sibs.length ? sibs[sibs.length - 1]!.sort_order + 1 : 1;
}

export function boardModule(deps: ContentDeps = {}) {
  return mod(
    'board',
    async (c, segs) => {
      const m = c.req.method;
      if (segs.length === 0 && m === 'GET') {
        const where = ['b.deleted_at_utc IS NULL'];
        const args: unknown[] = [];
        if (c.url.searchParams.get('site')) {
          const k = await siteKeyOf(c, c.url.searchParams.get('site'));
          if (k instanceof Response) return k;
          where.push('b.site_key = ?');
          args.push(k);
        }
        const only = c.url.searchParams.get('stage');
        if (only) {
          if (!STAGES.some((s) => s.code === only)) return jsonError(422, 'unknown_stage');
          where.push('b.stage_code = ?');
          args.push(only);
        }
        const rows = (await c.db.prepare(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY b.sort_order, b.board_card_key LIMIT 1000`).bind(...args).all<CardRow>()).results;
        return ok({ stages: STAGES.filter((s) => !only || s.code === only).map((s) => ({ ...s, cards: rows.filter((r) => r.stage_code === s.code).map(shape) })) });
      }
      if (segs[0] !== 'cards') return null;
      const [, uuid, action] = segs;

      if (segs.length === 1 && m === 'POST') {
        const b = await readBody(c.req, create);
        if (b instanceof Response) return b;
        const sk = await siteKeyOf(c, b.site);
        if (sk instanceof Response) return sk;
        const ck = await contentKey(c, b.content_uuid);
        if (ck instanceof Response) return ck;
        const sort = await position(c, b.stage_code, null, null);
        if (sort instanceof Response) return sort;
        const id = newUuid(c);
        const res = await batch(c.db, [
          c.db.prepare('INSERT INTO board_cards (board_card_uuid, site_key, stage_code, title, notes, platform_code, due_at_utc, content_item_key, sort_order, is_test, modified_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(id, sk, b.stage_code, b.title, b.notes, b.platform_code, b.due_at, ck, sort, isTestActor(c.actor) ? 1 : 0, c.actor),
          audit(c, 'board.create', 'board_cards', id, { stage: b.stage_code }),
        ]);
        if (res instanceof Response) return res;
        return ok({ card: shape((await cardByUuid(c, id))!) }, 201);
      }
      if (!isUuid(uuid)) return null;
      const card = await cardByUuid(c, uuid);
      if (!card) return jsonError(404, 'not found');

      if (segs.length === 2 && m === 'GET') return ok({ card: shape(card) });
      if (segs.length === 2 && m === 'PATCH') {
        const b = await readBody(c.req, update);
        if (b instanceof Response) return b;
        const set: Record<string, unknown> = {};
        if (b.title !== undefined) set.title = b.title;
        if (b.notes !== undefined) set.notes = b.notes;
        if (b.platform_code !== undefined) set.platform_code = b.platform_code;
        if (b.due_at !== undefined) set.due_at_utc = b.due_at;
        if (b.site !== undefined) {
          const sk = await siteKeyOf(c, b.site);
          if (sk instanceof Response) return sk;
          set.site_key = sk;
        }
        if (!Object.keys(set).length) return ok({ changed: false, card: shape(card) });
        const res = await batch(c.db, [updateRow(c.db, 'board_cards', 'board_card_uuid', uuid, b.row_version, set, c.actor), audit(c, 'board.update', 'board_cards', uuid, { changed: Object.keys(set) })]);
        if (res instanceof Response) return res;
        return ok({ changed: true, card: shape((await cardByUuid(c, uuid))!) });
      }
      if (segs.length === 2 && m === 'DELETE') {
        const denied = humanOnly(c);
        if (denied) return denied;
        const v = queryVersion(c);
        if (v === null) return jsonError(422, 'row_version_required');
        const res = await batch(c.db, [updateRow(c.db, 'board_cards', 'board_card_uuid', uuid, v, { deleted_at_utc: c.now().toISOString() }, c.actor), audit(c, 'board.delete', 'board_cards', uuid, {})]);
        if (res instanceof Response) return res;
        return ok({ deleted: true });
      }
      if (segs.length === 3 && action === 'move' && m === 'POST') {
        const b = await readBody(c.req, moveBody);
        if (b instanceof Response) return b;
        const sort = await position(c, b.stage_code, b.before_uuid, card.board_card_key);
        if (sort instanceof Response) return sort;
        const res = await batch(c.db, [updateRow(c.db, 'board_cards', 'board_card_uuid', uuid, b.row_version, { stage_code: b.stage_code, sort_order: sort }, c.actor), audit(c, 'board.move', 'board_cards', uuid, { from: card.stage_code, to: b.stage_code })]);
        if (res instanceof Response) return res;
        return ok({ card: shape((await cardByUuid(c, uuid))!) });
      }
      if (segs.length === 3 && action === 'link' && m === 'POST') {
        const b = await readBody(c.req, linkBody);
        if (b instanceof Response) return b;
        const ck = await contentKey(c, b.content_uuid);
        if (ck instanceof Response) return ck;
        const res = await batch(c.db, [updateRow(c.db, 'board_cards', 'board_card_uuid', uuid, b.row_version, { content_item_key: ck }, c.actor), audit(c, 'board.link', 'board_cards', uuid, { content: b.content_uuid })]);
        if (res instanceof Response) return res;
        return ok({ card: shape((await cardByUuid(c, uuid))!) });
      }
      return null;
    },
    deps,
  );
}
