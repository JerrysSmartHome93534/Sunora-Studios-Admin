// Block list operations for the editor (pure; the form holds the list). Every block gets a short `id` so lists can
// be keyed and dragged; the schema allows it and the API stores it.
import { BLOCK_TYPES, blockSchema, type Block, type BlockType } from '@tpl/core/blocks';

export { BLOCK_TYPES, type BlockType };

export const newId = (): string => `b${Math.random().toString(36).slice(2, 10)}`;

/** A fresh, empty block of a type. Reference blocks start without their reference (incomplete until picked). */
export function newBlock(type: BlockType): Block {
  const id = newId();
  switch (type) {
    case 'rich_text':
      return { id, type, html: '' };
    case 'heading':
      return { id, type, level: 2, text: '' };
    case 'image':
      return { id, type, media_uuid: '', alt: '', caption: '', link_url: '' };
    case 'gallery':
      return { id, type, media_uuids: [], layout: 'grid', caption: '' };
    case 'quote':
      return { id, type, text: '', source: '', outlet: '' };
    case 'embed':
      return { id, type, provider: 'youtube', url: '', title: '' };
    case 'button':
      return { id, type, label: '', url: '', style: 'primary' };
    case 'columns':
      return { id, type, columns: [{ blocks: [] }, { blocks: [] }] };
    case 'form':
      return { id, type, form_uuid: '' };
    case 'snippet':
      return { id, type, snippet_uuid: '' };
    case 'code':
      return { id, type, language: '', code: '' };
    case 'divider':
      return { id, type };
    case 'collection_list':
      return { id, type, collection: '', limit: 6 };
  }
}

/** Give every block (columns included) an id, keeping existing ones. Returns a new list. */
export function withIds(blocks: readonly Block[]): Block[] {
  return blocks.map((b) => {
    const out = { ...b, id: b.id ?? newId() } as Block;
    if (out.type === 'columns') out.columns = out.columns.map((c) => ({ blocks: withIds(c.blocks) as typeof c.blocks }));
    return out;
  });
}

export function insertAt<T>(list: readonly T[], index: number, item: T): T[] {
  const i = Math.max(0, Math.min(list.length, index));
  return [...list.slice(0, i), item, ...list.slice(i)];
}

export function move<T>(list: readonly T[], from: number, delta: number): T[] {
  const to = from + delta;
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return [...list];
  const out = [...list];
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x!);
  return out;
}

export const removeAt = <T>(list: readonly T[], index: number): T[] => list.filter((_, i) => i !== index);

export function duplicateAt(list: readonly Block[], index: number): Block[] {
  const b = list[index];
  if (!b) return [...list];
  return insertAt(list, index + 1, withIds([{ ...structuredClone(b), id: undefined } as Block])[0]!);
}

/** Is a block complete enough to save? (Schema-valid; the API refuses anything else.) */
export const blockReady = (b: unknown): boolean => blockSchema.safeParse(b).success;

/** The first schema problem of a block, as `path: message`, or ''. */
export function blockProblem(b: unknown): string {
  const r = blockSchema.safeParse(b);
  if (r.success) return '';
  const i = r.error.issues[0];
  return i ? `${i.path.join('.') || 'block'}: ${i.message}` : 'invalid';
}
