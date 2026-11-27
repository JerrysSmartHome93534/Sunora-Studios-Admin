// Form -> PATCH body. Rich text is sanitized here (and again by the API and the renderer). Blocks that are not
// complete yet (an image with no picture picked) and field values that would be refused stay in the form but are
// left out of the save, so autosave never loops on a 422; the editor marks them "not saved until complete".
import { blockSchema, type Block } from '@tpl/core/blocks';
import { fieldsFor, fieldsSchema } from '@tpl/core/kinds';
import { sanitizeHtml } from '@tpl/core/sanitize';
import type { ItemData } from './types.ts';

export type Patch = Omit<ItemData, 'canonical_url'> & { canonical_url: string | null };

function cleanBlock(b: Block): Block {
  if (b.type === 'rich_text') return { ...b, html: sanitizeHtml(b.html) };
  if (b.type === 'columns') return { ...b, columns: b.columns.map((c) => ({ blocks: c.blocks.map(cleanBlock).filter((x) => blockSchema.safeParse(x).success) as typeof c.blocks })) };
  return b;
}

/** Blocks ready to save, rich text sanitized. */
export function saveableBlocks(blocks: readonly Block[]): Block[] {
  return blocks.map(cleanBlock).filter((b) => blockSchema.safeParse(b).success);
}

/** Field values the kind (and, for entries, the collection's `extra` fields) accepts; the rest are reported by code. Rich text is sanitized. */
export function saveableFields(kind: string, fields: Record<string, unknown>, extra: readonly string[] = []): { fields: Record<string, unknown>; invalid: string[] } {
  const out: Record<string, unknown> = {};
  const invalid: string[] = [];
  const schema = fieldsSchema(kind, extra);
  for (const f of fieldsFor(kind, extra)) {
    let v = fields[f.code];
    if (v === undefined) continue;
    if (f.type === 'number') v = v === '' || v === null ? null : Number(v);
    if (f.type === 'richtext' && typeof v === 'string') v = sanitizeHtml(v);
    if (schema.safeParse({ [f.code]: v }).success) out[f.code] = v;
    else invalid.push(f.code);
  }
  return { fields: out, invalid };
}

export function buildPatch(kind: string, form: ItemData, extra: readonly string[] = []): Patch {
  return {
    title: form.title,
    slug: form.slug,
    summary: form.summary,
    fields: saveableFields(kind, form.fields, extra).fields,
    blocks: saveableBlocks(form.blocks),
    seo_title: form.seo_title,
    seo_description: form.seo_description,
    canonical_url: form.canonical_url && form.canonical_url.trim() ? form.canonical_url.trim() : null,
    share_media_uuid: form.share_media_uuid || null,
    is_noindex: form.is_noindex,
    is_featured: form.is_featured,
    tag_uuids: [...form.tag_uuids],
    author_uuids: [...form.author_uuids],
  };
}

/** Drop what the API would refuse outright (an http canonical, a home slug) so a save is never stuck. */
export function patchForSend(kind: string, p: Patch): Partial<Patch> {
  const out: Partial<Patch> = { ...p };
  if (out.canonical_url && !out.canonical_url.startsWith('https://')) delete out.canonical_url;
  if (kind === 'home') delete out.slug;
  else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.slug)) delete out.slug;
  if (!p.title.trim()) delete out.title;
  return out;
}
