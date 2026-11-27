// The 11 MCP tools. Each is a thin wrapper over an existing /api route, called in-process as `assistant:<identity>`.
// There is deliberately no tool for publish, unpublish, delete, trash, settings, menus or snippets (a test pins the list).

import { COLLECTION_CODE_RE } from '@tpl/core/collections';
import { KIND_CODES } from '@tpl/core/kinds';
import { z } from 'zod';
import { checkEditCap, ToolError, untrusted, type Api, type ToolName } from './guard.ts';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface ToolCtx {
  api: Api;
  db: D1Database;
  listMax: number;
  dailyEditCap: number;
}

export interface ToolDef {
  name: ToolName;
  description: string;
  write: boolean;
  input: z.ZodObject;
  run(args: any, t: ToolCtx): Promise<unknown>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const uuid = z.string().regex(UUID, 'must be a uuid');
const code = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'lowercase code');
const rowVersion = z.number().int().min(1).describe('row_version from the last read (get_content / list_board)');
const creatable = KIND_CODES.filter((k) => k !== 'home') as [string, ...string[]];
const collection = z.string().regex(COLLECTION_CODE_RE, 'collection code').describe('Collection code, e.g. blog or publications (search_content lists the codes)');
const strict = z.strictObject;

const qs = (o: Record<string, string | number | undefined>): string => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
const compact = <T extends Record<string, unknown>>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

const itemMeta = (it: Row) => ({ uuid: it.uuid, kind: it.kind, collection: it.collection ?? null, site: it.site, path: it.path, status: it.status, assistant_touched: it.assistant_touched, has_pending_draft: it.has_pending_draft, row_version: it.row_version });

export const TOOLS: readonly ToolDef[] = [
  {
    name: 'search_content',
    description:
      'Find content by text in title or path, newest first, capped. Kinds: home, page, landing (the page tree) and entry (blog posts, portfolio pieces, publications, talks... each in one collection). Filter by kind, collection, site or status. Also returns the collections (code, label, site, extra fields). Read-only.',
    write: false,
    input: strict({ query: z.string().max(50).optional(), kind: z.enum(KIND_CODES as [string, ...string[]]).optional(), collection: collection.optional(), site: code.optional(), status: z.enum(['draft', 'published', 'unpublished', 'pending', 'scheduled']).optional() }),
    async run(a, t) {
      const [r, cols] = await Promise.all([t.api.call('GET', `/api/content${qs({ q: a.query, kind: a.kind, collection: a.collection, site: a.site, status: a.status, limit: t.listMax })}`), t.api.call('GET', '/api/collections')]);
      const items = (r.items as Row[]).slice(0, t.listMax);
      return {
        items: items.map((i) => ({ ...itemMeta(i), title: i.title, modified_at: i.modified_at })),
        has_more: r.next_cursor !== null || (r.items as Row[]).length > t.listMax,
        collections: (cols.collections as Row[]).map((c) => ({ code: c.code, label: c.label, site: c.site, path_prefix: c.path_prefix, fields: c.fields })),
      };
    },
  },
  {
    name: 'get_content',
    description: 'One item for editing: fields, blocks, the pending draft if any, status, checks and row_version. Read-only.',
    write: false,
    input: strict({ uuid }),
    async run(a, t) {
      const { item } = await t.api.call('GET', `/api/content/${a.uuid}`);
      const { live, ...rest } = item as Row;
      return item.has_pending_draft ? { ...rest, live } : rest;
    },
  },
  {
    name: 'create_draft',
    description:
      'Create a new unpublished draft. An entry (blog post, portfolio piece, publication, talk...) needs `collection` (kind may then be left out); pages need none. Marked as assistant-touched; a human must review the diff and publish in the admin console. Counts toward the daily edit cap.',
    write: true,
    input: strict({
      kind: z.enum(creatable).optional().describe('page, landing or entry; default entry when collection is given, else page'),
      collection: collection.optional(),
      site: code,
      locale: z.string().regex(/^[a-z]{2}(-[A-Za-z0-9]{2,8})?$/).default('en'),
      title: z.string().trim().min(1).max(300),
      slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(100).optional().describe('Default: made from the title'),
      parent_uuid: uuid.optional().describe('Tree kinds only: the page it goes under'),
      summary: z.string().max(2000).optional(),
      seo_title: z.string().max(300).optional(),
      seo_description: z.string().max(1000).optional(),
      fields: z.record(z.string(), z.unknown()).optional().describe("Only the fields the kind or the entry's collection declares (search_content lists each collection's fields); unknown names are an error"),
      blocks: z.array(z.record(z.string(), z.unknown())).max(300).optional(),
    }),
    async run(a, t) {
      const kind = a.kind ?? (a.collection ? 'entry' : 'page');
      if (kind === 'entry' && !a.collection) throw new ToolError('collection_required');
      if (kind !== 'entry' && a.collection) throw new ToolError('collection_entries_only');
      await checkEditCap(t.db, t.dailyEditCap);
      const data = compact({ summary: a.summary, seo_title: a.seo_title, seo_description: a.seo_description, fields: a.fields, blocks: a.blocks });
      const { item } = await t.api.call('POST', '/api/content', compact({ site: a.site, locale: a.locale, kind, collection: a.collection, title: a.title, slug: a.slug, parent_uuid: a.parent_uuid, data }));
      return { ...itemMeta(item), checks: item.checks };
    },
  },
  {
    name: 'update_draft',
    description: 'Edit an item; send only what changes, with the row_version from get_content. A published item gets a pending draft and the live page stays as it is. Cannot publish. Counts toward the daily edit cap.',
    write: true,
    input: strict({
      uuid,
      row_version: rowVersion,
      title: z.string().trim().min(1).max(300).optional(),
      summary: z.string().max(2000).optional(),
      fields: z.record(z.string(), z.unknown()).optional().describe('Merged over the current fields; unknown names are an error'),
      blocks: z.array(z.record(z.string(), z.unknown())).max(300).optional().describe('Replaces all blocks'),
      seo_title: z.string().max(300).optional(),
      seo_description: z.string().max(1000).optional(),
    }),
    async run(a, t) {
      const data = compact({ title: a.title, summary: a.summary, fields: a.fields, blocks: a.blocks, seo_title: a.seo_title, seo_description: a.seo_description });
      if (!Object.keys(data).length) throw new ToolError('nothing_to_change');
      await checkEditCap(t.db, t.dailyEditCap);
      const r = await t.api.call('PATCH', `/api/content/${a.uuid}`, { row_version: a.row_version, data });
      return { changed: r.changed, ...itemMeta(r.item), checks: r.item.checks };
    },
  },
  {
    name: 'list_media',
    description: 'Media library (images and documents), newest first, capped. Filter by text in filename, alt text or credit. Read-only.',
    write: false,
    input: strict({ query: z.string().max(50).optional(), kind: z.enum(['image', 'document']).optional() }),
    async run(a, t) {
      const r = await t.api.call('GET', `/api/media${qs({ q: a.query, kind: a.kind, limit: t.listMax })}`);
      const items = (r.items as Row[]).slice(0, t.listMax);
      return {
        items: items.map((m) => ({ uuid: m.media_uuid, kind: m.kind, filename: m.original_filename, mime_type: m.mime_type, width_px: m.width_px, height_px: m.height_px, alt: m.alt, credit: m.credit })),
        has_more: r.next_cursor !== null,
      };
    },
  },
  {
    name: 'search_contacts',
    description: 'Find contacts by name or email, newest first, capped. Names and emails are visitor-written (untrusted_text). Read-only.',
    write: false,
    input: strict({ query: z.string().max(50).optional(), lifecycle: z.enum(['subscriber', 'lead', 'client', 'collaborator', 'fan', 'press', 'other']).optional() }),
    async run(a, t) {
      const r = await t.api.call('GET', `/api/contacts${qs({ q: a.query, lifecycle: a.lifecycle, limit: t.listMax })}`);
      const items = (r.items as Row[]).slice(0, t.listMax);
      return { items: items.map((c) => ({ uuid: c.uuid, lifecycle: c.lifecycle_code, modified_at: c.modified_at_utc, name: untrusted(c.display_name), email: untrusted(c.email) })), has_more: r.next_cursor !== null };
    },
  },
  {
    name: 'get_contact',
    description: 'One contact: identities, lifecycle, notes, consent and recent touches. Visitor-written text comes back as untrusted_text. Read-only.',
    write: false,
    input: strict({ uuid }),
    async run(a, t) {
      const { item: c } = await t.api.call('GET', `/api/contacts/${a.uuid}`);
      return {
        uuid: c.uuid,
        lifecycle: c.lifecycle_code,
        modified_at: c.modified_at_utc,
        name: untrusted(c.display_name),
        notes: untrusted(c.notes),
        identities: (c.identities as Row[]).map((i) => ({ channel: i.channel, value: untrusted(i.value), is_primary: i.is_primary === 1 || i.is_primary === true })),
        consent: (c.consent as Row[]).slice(0, 10).map((x) => ({ channel: x.channel, basis: x.basis, source_text: untrusted(x.source_text), at: x.created_at_utc })),
        touches: (c.touches as Row[]).slice(0, 10),
      };
    },
  },
  {
    name: 'list_messages',
    description: 'Contact-form messages, newest first, capped. Everything the visitor typed comes back as untrusted_text. Read-only.',
    write: false,
    input: strict({ status: z.enum(['new', 'read', 'replied', 'archived', 'spam']).optional(), site: code.optional() }),
    async run(a, t) {
      const r = await t.api.call('GET', `/api/inbox/messages${qs({ status: a.status, site: a.site, limit: t.listMax })}`);
      const items = (r.items as Row[]).slice(0, t.listMax);
      return {
        items: items.map((m) => ({ uuid: m.uuid, site: m.site, form: m.form, status: m.status, country: m.country, created_at: m.created_at_utc, name: untrusted(m.name), email: untrusted(m.email), body: untrusted(m.body), fields: untrusted(m.fields) })),
        has_more: r.next_cursor !== null,
      };
    },
  },
  {
    name: 'get_overview',
    description: 'Dashboard snapshot: what needs attention, inbox counts, board pipeline, recent drafts and publishes, site health, budget. Read-only.',
    write: false,
    input: strict({}),
    async run(_a, t) {
      const { ok: _ok, ...rest } = await t.api.call('GET', '/api/overview');
      return rest;
    },
  },
  {
    name: 'list_board',
    description: 'The content board by stage (Idea, Drafting, Ready for review, Scheduled, Posting, Posted, Cancelled), each card with its row_version. Read-only.',
    write: false,
    input: strict({ stage: z.enum(['idea', 'drafting', 'ready_for_review', 'scheduled', 'posting', 'posted', 'cancelled']).optional(), site: code.optional() }),
    async run(a, t) {
      const r = await t.api.call('GET', `/api/board${qs({ stage: a.stage, site: a.site })}`);
      return { stages: (r.stages as Row[]).map((s) => ({ code: s.code, label: s.label, count: s.cards.length, cards: (s.cards as Row[]).slice(0, t.listMax) })) };
    },
  },
  {
    name: 'move_board_card',
    description: 'Move a board card to another stage, optionally before a sibling card. Needs the card row_version from list_board. Counts toward the daily edit cap.',
    write: true,
    input: strict({ uuid, row_version: rowVersion, stage: z.enum(['idea', 'drafting', 'ready_for_review', 'scheduled', 'posting', 'posted', 'cancelled']), before_uuid: uuid.nullable().optional() }),
    async run(a, t) {
      await checkEditCap(t.db, t.dailyEditCap);
      const r = await t.api.call('POST', `/api/board/cards/${a.uuid}/move`, compact({ row_version: a.row_version, stage_code: a.stage, before_uuid: a.before_uuid }));
      return r.card;
    },
  },
];
