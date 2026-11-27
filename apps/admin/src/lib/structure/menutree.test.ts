import { describe, expect, it } from 'vitest';
import { buildTree, canIndent, countNodes, flattenTree, indent, MAX_MENU_DEPTH, moveSibling, outdent, treeDepth } from './menutree.ts';
import type { MenuItem } from './types.ts';

const it_ = (uuid: string, parent: string | null, order: number): MenuItem => ({ uuid, parent_uuid: parent, sort_order: order, label: uuid, content_uuid: null, content_title: null, content_path: null, content_status: null, external_url: 'https://x.test', is_new_tab: false, row_version: 1 });
const flat = [it_('b', null, 2), it_('a', null, 1), it_('a2', 'a', 2), it_('a1', 'a', 1), it_('c', null, 3)];
const ids = (t: ReturnType<typeof buildTree>) => flattenTree(t).map((x) => `${x.uuid}<${x.parent_uuid ?? ''}`);

describe('menu tree', () => {
  it('builds by parent and sort order', () => {
    const t = buildTree(flat);
    expect(t.map((n) => n.id)).toEqual(['a', 'b', 'c']);
    expect(t[0]!.children.map((n) => n.id)).toEqual(['a1', 'a2']);
    expect(treeDepth(t)).toBe(2);
    expect(countNodes(t)).toBe(5);
  });
  it('flattens in pre-order with parents: the reorder payload', () => {
    expect(ids(buildTree(flat))).toEqual(['a<', 'a1<a', 'a2<a', 'b<', 'c<']);
  });
  it('round-trips: flatten then rebuild gives the same tree', () => {
    const t = buildTree(flat);
    const again = buildTree(flattenTree(t).map((x, n) => ({ ...it_(x.uuid, x.parent_uuid, n + 1) })));
    expect(ids(again)).toEqual(ids(t));
  });
  it('treats an item whose parent is missing as top level', () => {
    expect(buildTree([it_('x', 'gone', 1)]).map((n) => n.id)).toEqual(['x']);
  });
  it('moves among siblings only, and not past the ends', () => {
    const t = buildTree(flat);
    expect(moveSibling(t, 'b', -1).map((n) => n.id)).toEqual(['b', 'a', 'c']);
    expect(moveSibling(t, 'a', -1).map((n) => n.id)).toEqual(['a', 'b', 'c']);
    expect(moveSibling(t, 'c', 1).map((n) => n.id)).toEqual(['a', 'b', 'c']);
    expect(moveSibling(t, 'a2', -1)[0]!.children.map((n) => n.id)).toEqual(['a2', 'a1']);
  });
  it('indents under the sibling above, outdents after the parent', () => {
    const t = buildTree(flat);
    expect(ids(indent(t, 'b'))).toEqual(['a<', 'a1<a', 'a2<a', 'b<a', 'c<']);
    expect(indent(t, 'a')).toEqual(t); // nothing above it
    expect(ids(outdent(t, 'a1'))).toEqual(['a<', 'a2<a', 'a1<', 'b<', 'c<']);
    expect(outdent(t, 'a')).toEqual(t); // already top level
  });
  it('refuses an indent that would pass the depth limit', () => {
    const deep = buildTree([it_('a', null, 1), it_('b', 'a', 1), it_('c', 'b', 1), it_('d', 'b', 2)]);
    expect(treeDepth(deep)).toBe(MAX_MENU_DEPTH);
    expect(canIndent(deep, 'd')).toBe(false);
    expect(indent(deep, 'd')).toEqual(deep);
    expect(canIndent(buildTree(flat), 'b')).toBe(true);
    expect(canIndent(buildTree(flat), 'a')).toBe(false);
  });
  it('never mutates its input', () => {
    const t = buildTree(flat);
    const before = JSON.stringify(t);
    moveSibling(t, 'b', -1);
    indent(t, 'b');
    outdent(t, 'a1');
    expect(JSON.stringify(t)).toBe(before);
  });
});
