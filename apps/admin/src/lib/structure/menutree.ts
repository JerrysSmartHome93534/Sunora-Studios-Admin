// Menu items as a tree: build it from the API's flat list, flatten it back to the reorder payload, and the keyboard
// moves (up, down, indent, outdent). All pure and immutable; the screen only holds the result.
import type { MenuItem } from './types.ts';

/** The server allows three levels (menus.ts MAX_DEPTH). */
export const MAX_MENU_DEPTH = 3;

export type MenuAction = 'up' | 'down' | 'in' | 'out';

/** `id` is what svelte-dnd-action needs on every item. */
export interface MenuNode {
  id: string;
  item: MenuItem;
  children: MenuNode[];
}

export function buildTree(items: readonly MenuItem[]): MenuNode[] {
  const byId = new Map(items.map((i) => [i.uuid, i]));
  const sorted = [...items].sort((a, b) => a.sort_order - b.sort_order || a.uuid.localeCompare(b.uuid));
  const nodes = new Map<string, MenuNode>(sorted.map((i) => [i.uuid, { id: i.uuid, item: i, children: [] }]));
  const roots: MenuNode[] = [];
  for (const i of sorted) {
    const n = nodes.get(i.uuid)!;
    const p = i.parent_uuid && byId.has(i.parent_uuid) ? nodes.get(i.parent_uuid) : undefined;
    (p ? p.children : roots).push(n);
  }
  return roots;
}

/** Pre-order list of `{uuid, parent_uuid}`: exactly the body of POST /api/menus/:uuid/items/reorder. */
export function flattenTree(nodes: readonly MenuNode[], parent: string | null = null): { uuid: string; parent_uuid: string | null }[] {
  return nodes.flatMap((n) => [{ uuid: n.id, parent_uuid: parent }, ...flattenTree(n.children, n.id)]);
}

/** Levels in the tree: no items 0, a flat list 1. */
export const treeDepth = (nodes: readonly MenuNode[]): number => (nodes.length ? 1 + Math.max(...nodes.map((n) => treeDepth(n.children))) : 0);

/** Same tree after an edit that put `items` somewhere else: true when it still fits the depth limit. */
export const fitsDepth = (nodes: readonly MenuNode[], max = MAX_MENU_DEPTH): boolean => treeDepth(nodes) <= max;

export function countNodes(nodes: readonly MenuNode[]): number {
  return nodes.reduce((n, x) => n + 1 + countNodes(x.children), 0);
}

interface Found {
  list: MenuNode[];
  index: number;
  parent: MenuNode | null;
}
function find(nodes: MenuNode[], id: string, parent: MenuNode | null = null): Found | null {
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i]!.id === id) return { list: nodes, index: i, parent };
    const f = find(nodes[i]!.children, id, nodes[i]!);
    if (f) return f;
  }
  return null;
}
const clone = (nodes: readonly MenuNode[]): MenuNode[] => nodes.map((n) => ({ ...n, children: clone(n.children) }));

/** Swap with the neighbour above (-1) or below (+1). Unchanged tree when there is none. */
export function moveSibling(nodes: readonly MenuNode[], id: string, delta: -1 | 1): MenuNode[] {
  const t = clone(nodes);
  const f = find(t, id);
  const j = f ? f.index + delta : -1;
  if (!f || j < 0 || j >= f.list.length) return t;
  [f.list[f.index], f.list[j]] = [f.list[j]!, f.list[f.index]!];
  return t;
}

/** Make the item the last child of the sibling above it. No-op when it has no sibling above or the depth limit would be exceeded. */
export function indent(nodes: readonly MenuNode[], id: string, max = MAX_MENU_DEPTH): MenuNode[] {
  const t = clone(nodes);
  const f = find(t, id);
  if (!f || f.index === 0) return t;
  const prev = f.list[f.index - 1]!;
  const [me] = f.list.splice(f.index, 1);
  prev.children.push(me!);
  if (!fitsDepth(t, max)) return clone(nodes);
  return t;
}

/** Make the item the sibling right after its parent. No-op at the top level. */
export function outdent(nodes: readonly MenuNode[], id: string): MenuNode[] {
  const t = clone(nodes);
  const f = find(t, id);
  if (!f || !f.parent) return t;
  const g = find(t, f.parent.id)!;
  const [me] = f.list.splice(f.index, 1);
  g.list.splice(g.index + 1, 0, me!);
  return t;
}

/** Can this item be indented (a sibling above it, and the depth limit still holds)? */
export const canIndent = (nodes: readonly MenuNode[], id: string, max = MAX_MENU_DEPTH): boolean => JSON.stringify(flattenTree(indent(nodes, id, max))) !== JSON.stringify(flattenTree(nodes));
