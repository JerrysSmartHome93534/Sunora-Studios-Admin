<script lang="ts" module>
  // Shared drag state for every zone of one tree: empty child zones grow while something is dragged.
  export const drag = $state({ active: false });
</script>

<script lang="ts">
  // One level of the page tree: a svelte-dnd-action zone (shared type, so items move between levels). Dropping an item
  // here asks the API to move it under `parent`, before the next sibling. Only the grip starts a drag.
  import { dragHandle, dragHandleZone, TRIGGERS, type DndEvent } from 'svelte-dnd-action';
  import GripVertical from '@lucide/svelte/icons/grip-vertical';
  import Badge from '#lib/components/ui/Badge.svelte';
  import { m, t } from '#lib/i18n.ts';
  import TreeZone from './TreeZone.svelte';
  import type { TreeNode } from './types.ts';
  import type { Snippet } from 'svelte';

  type Row = TreeNode & { id: string };
  let { nodes, parent, depth = 0, selected = $bindable(), href, actions, ondrop }: { nodes: TreeNode[]; parent: string | null; depth?: number; selected: string[]; href: (uuid: string) => string; actions: Snippet<[TreeNode]>; ondrop: (uuid: string, parent: string | null, before: string | null) => void } = $props();
  let items = $state<Row[]>([]);
  $effect(() => {
    items = nodes.map((n) => ({ ...n, id: n.uuid }));
  });
  function consider(e: CustomEvent<DndEvent<Row>>): void {
    items = e.detail.items;
    if (e.detail.info.trigger === TRIGGERS.DRAG_STARTED) drag.active = true;
  }
  function finalize(e: CustomEvent<DndEvent<Row>>): void {
    items = e.detail.items;
    drag.active = false;
    if (e.detail.info.trigger !== TRIGGERS.DROPPED_INTO_ZONE) return;
    const i = items.findIndex((x) => x.id === e.detail.info.id);
    if (i < 0) return;
    ondrop(e.detail.info.id, parent, items[i + 1]?.uuid ?? null);
  }
</script>

<ul
  class="flex flex-col gap-1 {depth ? 'ml-6 border-l border-line pl-2' : ''} {drag.active && !items.length ? 'min-h-8 rounded-card border border-dashed border-line' : 'min-h-1'}"
  use:dragHandleZone={{ items, type: 'page-tree', flipDurationMs: 120, dropTargetStyle: { outline: '2px dashed var(--accent-border)' } }}
  onconsider={consider}
  onfinalize={finalize}
  aria-label={depth ? m.ed_tree_children() : m.ed_tree_label()}
  data-tree-zone={parent ?? 'root'}
>
  {#each items as n (n.id)}
    <li data-tree-item={n.uuid} data-title={n.title}>
      <div class="flex items-center gap-2 rounded-card border border-line bg-surface px-2 py-1.5">
        <span use:dragHandle class="cursor-grab text-muted" aria-label={m.ed_tree_drag({ title: n.title })} data-testid="drag-{n.uuid}"><GripVertical class="size-4" aria-hidden="true" /></span>
        <input type="checkbox" value={n.uuid} bind:group={selected} aria-label={m.ed_select_item({ title: n.title })} />
        <a class="min-w-0 flex-1 truncate font-medium text-strong hover:underline" href={href(n.uuid)} title={n.title || m.ed_untitled()}>{n.title || m.ed_untitled()}</a>
        <span class="hidden text-xs text-muted sm:inline">{n.path}</span>
        <Badge tone={n.status === 'published' ? 'ok' : 'neutral'}>{t(`ed_status_${n.status}`)}</Badge>
        {#if n.has_pending_draft}<Badge tone="warn">{m.ed_pending()}</Badge>{/if}
        {#if n.kind !== 'page'}<span class="text-xs text-muted">{t(`ed_kind_${n.kind}`)}</span>{/if}
        {@render actions(n)}
      </div>
      <TreeZone nodes={n.children} parent={n.uuid} depth={depth + 1} bind:selected {href} {actions} {ondrop} />
    </li>
  {/each}
</ul>
