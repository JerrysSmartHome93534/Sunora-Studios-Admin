<script lang="ts">
  // Ordered list of blocks with add / move up / move down / duplicate / remove. Incomplete blocks (no picture, no
  // form chosen) are marked: they stay here but are not saved until complete (payload.ts).
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Copy from '@lucide/svelte/icons/copy';
  import Trash from '@lucide/svelte/icons/trash-2';
  import { t, m } from '#lib/i18n.ts';
  import BlockEditor from './BlockEditor.svelte';
  import { blockProblem, duplicateAt, insertAt, move, newBlock, removeAt, type BlockType } from './blockops.ts';
  import type { Refs } from './refs.svelte.ts';
  import type { Block } from './types.ts';

  let { blocks = $bindable(), refs, allowed, onchange, nested = false }: { blocks: Block[]; refs: Refs; allowed: readonly BlockType[]; onchange: () => void; nested?: boolean } = $props();
  let adding = $state<BlockType>('rich_text');
  const uid = $props.id();
  const name = (type: string) => t(`ed_blk_${type}`);
  const set = (next: Block[]) => {
    blocks = next;
    onchange();
  };
  const tool = 'inline-flex size-8 items-center justify-center rounded-card text-muted hover:bg-surface-muted hover:text-strong disabled:opacity-[var(--disabled-opacity)]';
</script>

<div class="flex flex-col gap-3" data-testid={nested ? undefined : 'block-list'}>
  {#each blocks as b, i (b.id ?? i)}
    {@const problem = blockProblem(b)}
    <section class="rounded-card border border-line bg-surface p-3" aria-label={m.ed_blk_label({ type: name(b.type), n: i + 1 })} data-block-type={b.type}>
      <header class="mb-2 flex items-center gap-1">
        <h3 class="flex-1 text-sm font-semibold text-strong">{name(b.type)}</h3>
        <button type="button" class={tool} disabled={i === 0} onclick={() => set(move(blocks, i, -1))} title={m.ed_blk_up()}><ArrowUp class="size-4" aria-hidden="true" /><span class="sr-only">{m.ed_blk_up()}: {name(b.type)} {i + 1}</span></button>
        <button type="button" class={tool} disabled={i === blocks.length - 1} onclick={() => set(move(blocks, i, 1))} title={m.ed_blk_down()}><ArrowDown class="size-4" aria-hidden="true" /><span class="sr-only">{m.ed_blk_down()}: {name(b.type)} {i + 1}</span></button>
        <button type="button" class={tool} onclick={() => set(duplicateAt(blocks, i))} title={m.ed_blk_duplicate()}><Copy class="size-4" aria-hidden="true" /><span class="sr-only">{m.ed_blk_duplicate()}: {name(b.type)} {i + 1}</span></button>
        <button type="button" class={tool} onclick={() => set(removeAt(blocks, i))} title={m.ed_blk_remove()}><Trash class="size-4" aria-hidden="true" /><span class="sr-only">{m.ed_blk_remove()}: {name(b.type)} {i + 1}</span></button>
      </header>
      <BlockEditor bind:block={blocks[i]!} {refs} {allowed} {onchange} />
      {#if problem && b.type !== 'rich_text'}<p class="mt-2 text-xs text-warn">{m.ed_blk_incomplete()}</p>{/if}
    </section>
  {/each}
  {#if !blocks.length}<p class="text-sm text-muted">{m.ed_blk_empty()}</p>{/if}
  <div class="flex flex-wrap items-center gap-2">
    <label class="sr-only" for="{uid}-add">{m.ed_blk_type()}</label>
    <select id="{uid}-add" class="h-9 rounded-card border border-line bg-surface px-2 text-sm text-strong" bind:value={adding} data-testid={nested ? undefined : 'add-block-type'}>
      {#each allowed as type (type)}<option value={type}>{name(type)}</option>{/each}
    </select>
    <button type="button" class="h-9 rounded-card border border-line bg-surface px-3 text-sm font-medium text-strong hover:bg-surface-muted" onclick={() => set(insertAt(blocks, blocks.length, newBlock(adding)))} data-testid={nested ? undefined : 'add-block'}>{m.ed_blk_add()}</button>
  </div>
</div>
