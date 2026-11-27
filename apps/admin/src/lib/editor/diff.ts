// Client-side field diff (same output shape as the API's compare), used by the conflict dialog to show
// "your unsaved edits" against "the version saved elsewhere" before anything is sent.
import { diffLines, diffWords } from 'diff';
import { plainText } from '@tpl/core/sanitize';
import type { Block, FieldChange, Part } from './types.ts';
import { canon } from './canon.ts';

const toParts = (p: { added?: boolean; removed?: boolean; value: string }[]): Part[] => p.map((x) => (x.added ? { added: true as const, value: x.value } : x.removed ? { removed: true as const, value: x.value } : { value: x.value }));

/** One readable line per block. */
export function blockLines(blocks: readonly Block[]): string {
  return blocks
    .map((b) => {
      switch (b.type) {
        case 'rich_text':
          return `[text] ${plainText(b.html)}`;
        case 'heading':
          return `[heading] ${b.text}`;
        case 'image':
          return `[image] ${b.alt ?? ''} ${b.caption ?? ''}`.trim();
        case 'gallery':
          return `[gallery] ${b.media_uuids.length}`;
        case 'quote':
          return `[quote] ${b.text}`;
        case 'embed':
          return `[embed] ${b.url}`;
        case 'button':
          return `[button] ${b.label} -> ${b.url}`;
        case 'columns':
          return `[columns] ${b.columns.map((c) => blockLines(c.blocks).replace(/\n/g, ' / ')).join(' | ')}`;
        case 'code':
          return `[code] ${b.code.replace(/\n/g, ' ⏎ ')}`;
        default:
          return `[${b.type}]`;
      }
    })
    .join('\n');
}

export function compareData(a: Record<string, unknown>, b: Record<string, unknown>): FieldChange[] {
  const flat = (d: Record<string, unknown>) => {
    const m = new Map<string, unknown>();
    for (const [k, v] of Object.entries(d)) {
      if (k === 'fields' && v && typeof v === 'object') for (const [fk, fv] of Object.entries(v)) m.set(`fields.${fk}`, fv);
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
    if (canon(x ?? null) === canon(y ?? null)) continue;
    if (key === 'blocks') out.push({ field: key, type: 'blocks', before: x, after: y, parts: toParts(diffLines(blockLines((x as Block[]) ?? []), blockLines((y as Block[]) ?? []))) });
    else if ((typeof x === 'string' || x == null) && (typeof y === 'string' || y == null)) {
      const t = (v: unknown) => (typeof v === 'string' ? (v.includes('<') ? plainText(v) : v) : '');
      out.push({ field: key, type: 'text', before: x ?? null, after: y ?? null, parts: toParts(diffWords(t(x), t(y))) });
    } else out.push({ field: key, type: 'value', before: x ?? null, after: y ?? null });
  }
  return out;
}
