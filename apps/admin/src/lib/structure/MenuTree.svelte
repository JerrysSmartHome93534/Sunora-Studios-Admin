<script lang="ts">
  import { dndzone, type DndEvent } from 'svelte-dnd-action';
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Grip from '@lucide/svelte/icons/grip';
  import IndentDecrease from '@lucide/svelte/icons/list-indent-decrease';
  import IndentIncrease from '@lucide/svelte/icons/list-indent-increase';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Trash from '@lucide/svelte/icons/trash';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import { m } from '#lib/i18n.ts';
  import Self from './MenuTree.svelte';
  import { MAX_MENU_DEPTH, type MenuAction as Action, type MenuNode } from './menutree.ts';

  let {
    nodes = $bindable(),
    depth = 1,
    onchange,
    onaction,
    onedit,
    ondelete,
    canIn,
  }: {
    nodes: MenuNode[];
    depth?: number;
    onchange: () => void;
    onaction: (id: string, a: Action) => void;
    onedit: (n: MenuNode) => void;
    ondelete: (n: MenuNode) => void;
    canIn: (id: string) => boolean;
  } = $props();
</script>

<ul
  class="flex flex-col gap-1 {depth > 1 ? 'ml-6 min-h-2 border-l border-line pl-2' : ''}"
  data-depth={depth}
  use:dndzone={{ items: nodes, flipDurationMs: 100, type: 'menu-item', dropFromOthersDisabled: depth > MAX_MENU_DEPTH, dropTargetStyle: {} }}
  onconsider={(e: CustomEvent<DndEvent<MenuNode>>) => (nodes = e.detail.items)}
  onfinalize={(e: CustomEvent<DndEvent<MenuNode>>) => {
    nodes = e.detail.items;
    onchange();
  }}
>
  {#each nodes as n (n.id)}
    <li data-menu-item={n.id} data-label={n.item.label}>
      <div class="flex flex-wrap items-center gap-2 rounded-card border border-line bg-surface px-2 py-1.5">
        <Grip class="size-4 shrink-0 cursor-grab text-muted" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <span class="font-medium text-strong">{n.item.label || n.item.content_title || n.item.external_url}</span>
          <span class="ml-2 text-xs text-muted">{n.item.content_uuid ? (n.item.content_path ?? n.item.content_title) : n.item.external_url}</span>
        </div>
        {#if n.item.is_new_tab}<Badge>{m.sx_menu_new_tab_badge()}</Badge>{/if}
        {#if n.item.content_uuid && n.item.content_status && n.item.content_status !== 'published'}<Badge tone="warn">{m.sx_menu_not_live()}</Badge>{/if}
        <div class="flex">
          <Button variant="ghost" size="icon" aria-label={m.sx_menu_up({ name: n.item.label })} onclick={() => onaction(n.id, 'up')} data-testid="item-up"><ArrowUp class="size-4" aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon" aria-label={m.sx_menu_down({ name: n.item.label })} onclick={() => onaction(n.id, 'down')} data-testid="item-down"><ArrowDown class="size-4" aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon" aria-label={m.sx_menu_indent({ name: n.item.label })} disabled={!canIn(n.id)} onclick={() => onaction(n.id, 'in')}><IndentIncrease class="size-4" aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon" aria-label={m.sx_menu_outdent({ name: n.item.label })} disabled={depth === 1} onclick={() => onaction(n.id, 'out')}><IndentDecrease class="size-4" aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon" aria-label={m.sx_edit_named({ name: n.item.label })} onclick={() => onedit(n)}><Pencil class="size-4" aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon" aria-label={m.sx_delete_named({ name: n.item.label })} onclick={() => ondelete(n)}><Trash class="size-4" aria-hidden="true" /></Button>
        </div>
      </div>
      <Self bind:nodes={n.children} depth={depth + 1} {onchange} {onaction} {onedit} {ondelete} {canIn} />
    </li>
  {/each}
</ul>
