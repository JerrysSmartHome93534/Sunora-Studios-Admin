<script lang="ts">
  // The inputs for one block, by type (every type in @tpl/core/blocks). Edits mutate the block in place; `onchange`
  // tells the editor (autosave, preview). Columns hold their own BlockList (no nested columns).
  import Input from '#lib/components/ui/Input.svelte';
  import Textarea from '#lib/components/ui/Textarea.svelte';
  import { EMBED_PROVIDERS, type Block } from '@tpl/core/blocks';
  import { LIST_STYLES } from '@tpl/core/collections';
  import { session } from '#lib/stores/session.svelte.ts';
  import { m, t } from '#lib/i18n.ts';
  import BlockList from './BlockList.svelte';
  import MediaPicker from './MediaPicker.svelte';
  import RichText from './RichText.svelte';
  import type { Refs } from './refs.svelte.ts';
  import type { BlockType } from './blockops.ts';

  let { block = $bindable(), refs, allowed, onchange }: { block: Block; refs: Refs; allowed: readonly BlockType[]; onchange: () => void } = $props();
  const uid = $props.id();
  const sel = 'h-9 w-full rounded-card border border-line bg-surface px-2 text-sm text-strong';
  const lab = 'mb-1 block text-sm font-medium text-strong';
  // collection_list: the item's own site's collections (Refs knows the site).
  const siteCollections = $derived((session.data?.collections ?? []).filter((c) => c.site === refs.site));
</script>

{#snippet field(id: string, label: string, help?: string)}
  <label class={lab} for="{uid}-{id}">{label}</label>
  {#if help}<p class="-mt-0.5 mb-1 text-xs text-muted" id="{uid}-{id}-h">{help}</p>{/if}
{/snippet}

<div class="flex flex-col gap-3">
  {#if block.type === 'rich_text'}
    <RichText bind:html={block.html} label={m.ed_blk_rich_text()} {onchange} />
  {:else if block.type === 'heading'}
    <div class="grid gap-3 sm:grid-cols-[1fr_8rem]">
      <div>{@render field('text', m.ed_f_heading_text())}<Input id="{uid}-text" bind:value={block.text} maxlength={300} /></div>
      <div>
        {@render field('lvl', m.ed_f_heading_level())}
        <select id="{uid}-lvl" class={sel} bind:value={block.level} onchange={onchange}><option value={2}>H2</option><option value={3}>H3</option><option value={4}>H4</option></select>
      </div>
    </div>
  {:else if block.type === 'image'}
    <div>
      <span class={lab}>{m.ed_f_image()}</span>
      <MediaPicker {refs} value={block.media_uuid} label={m.ed_f_image()} onpick={(u) => ((block = { ...block, media_uuid: u } as Block), onchange())} />
    </div>
    <div>{@render field('alt', m.ed_f_alt(), m.ed_f_alt_help())}<Input id="{uid}-alt" bind:value={block.alt} maxlength={500} aria-describedby="{uid}-alt-h" placeholder={block.media_uuid ? refs.mediaAlt(block.media_uuid) : ''} /></div>
    <div>{@render field('cap', m.ed_f_caption())}<Input id="{uid}-cap" bind:value={block.caption} maxlength={500} /></div>
    <div>{@render field('link', m.ed_f_image_link(), m.ed_f_link_help())}<Input id="{uid}-link" bind:value={block.link_url} placeholder="https://" aria-describedby="{uid}-link-h" /></div>
  {:else if block.type === 'gallery'}
    <div>
      <span class={lab}>{m.ed_f_gallery_items({ n: block.media_uuids.length })}</span>
      <ul class="mb-2 flex flex-col gap-1">
        {#each block.media_uuids as u, i (u + i)}
          <li class="flex items-center gap-2 text-sm">
            <span class="flex-1">{refs.mediaName(u)}</span>
            <button type="button" class="rounded-card px-2 text-muted hover:text-strong" onclick={() => ((block = { ...block, media_uuids: block.type === 'gallery' ? block.media_uuids.filter((_, j) => j !== i) : [] } as Block), onchange())}>{m.ed_remove()}<span class="sr-only"> {refs.mediaName(u)}</span></button>
          </li>
        {/each}
      </ul>
      <MediaPicker {refs} label={m.ed_f_gallery_add()} onpick={(u) => u && ((block = { ...block, media_uuids: block.type === 'gallery' ? [...block.media_uuids, u] : [] } as Block), onchange())} />
    </div>
    <div class="grid gap-3 sm:grid-cols-2">
      <div>{@render field('lay', m.ed_f_layout())}<select id="{uid}-lay" class={sel} bind:value={block.layout} onchange={onchange}><option value="grid">{m.ed_f_layout_grid()}</option><option value="carousel">{m.ed_f_layout_carousel()}</option></select></div>
      <div>{@render field('gcap', m.ed_f_caption())}<Input id="{uid}-gcap" bind:value={block.caption} maxlength={500} /></div>
    </div>
  {:else if block.type === 'quote'}
    <div>{@render field('q', m.ed_f_quote())}<Textarea id="{uid}-q" bind:value={block.text} maxlength={2000} /></div>
    <div class="grid gap-3 sm:grid-cols-2">
      <div>{@render field('src', m.ed_f_quote_source())}<Input id="{uid}-src" bind:value={block.source} maxlength={200} /></div>
      <div>{@render field('out', m.ed_f_quote_outlet())}<Input id="{uid}-out" bind:value={block.outlet} maxlength={200} /></div>
    </div>
  {:else if block.type === 'embed'}
    <div class="grid gap-3 sm:grid-cols-[10rem_1fr]">
      <div>{@render field('prov', m.ed_f_provider())}<select id="{uid}-prov" class={sel} bind:value={block.provider} onchange={onchange}>{#each Object.keys(EMBED_PROVIDERS) as p (p)}<option value={p}>{p}</option>{/each}</select></div>
      <div>{@render field('url', m.ed_f_embed_url(), m.ed_f_embed_help())}<Input id="{uid}-url" bind:value={block.url} placeholder="https://" aria-describedby="{uid}-url-h" /></div>
    </div>
    <div>{@render field('etitle', m.ed_f_embed_title())}<Input id="{uid}-etitle" bind:value={block.title} maxlength={200} /></div>
  {:else if block.type === 'button'}
    <div class="grid gap-3 sm:grid-cols-[1fr_1fr_9rem]">
      <div>{@render field('bl', m.ed_f_button_label())}<Input id="{uid}-bl" bind:value={block.label} maxlength={100} /></div>
      <div>{@render field('bu', m.ed_f_button_url(), m.ed_f_link_help())}<Input id="{uid}-bu" bind:value={block.url} placeholder="https://" aria-describedby="{uid}-bu-h" /></div>
      <div>{@render field('bs', m.ed_f_button_style())}<select id="{uid}-bs" class={sel} bind:value={block.style} onchange={onchange}><option value="primary">{m.ed_f_style_primary()}</option><option value="secondary">{m.ed_f_style_secondary()}</option></select></div>
    </div>
  {:else if block.type === 'columns'}
    <div class="flex items-center gap-2 text-sm">
      <span>{m.ed_f_columns({ n: block.columns.length })}</span>
      <button type="button" class="rounded-card border border-line px-2 py-1" disabled={block.columns.length >= 4} onclick={() => block.type === 'columns' && (block.columns.push({ blocks: [] }), onchange())}>{m.ed_f_columns_add()}</button>
      <button type="button" class="rounded-card border border-line px-2 py-1" disabled={block.columns.length <= 2} onclick={() => block.type === 'columns' && (block.columns.pop(), onchange())}>{m.ed_f_columns_remove()}</button>
    </div>
    <div class="grid gap-3 md:grid-cols-2">
      {#each block.columns as col, j (j)}
        <div class="rounded-card border border-dashed border-line p-2">
          <p class="mb-2 text-xs font-semibold text-muted">{m.ed_f_column_n({ n: j + 1 })}</p>
          <BlockList bind:blocks={col.blocks} {refs} allowed={allowed.filter((t) => t !== 'columns')} {onchange} nested />
        </div>
      {/each}
    </div>
  {:else if block.type === 'form'}
    <div>
      {@render field('form', m.ed_f_form(), m.ed_f_form_help())}
      <select id="{uid}-form" class={sel} bind:value={block.form_uuid} onchange={onchange} aria-describedby="{uid}-form-h">
        <option value="">{m.ed_choose()}</option>
        {#each refs.forms as f (f.uuid)}<option value={f.uuid}>{f.display}</option>{/each}
      </select>
    </div>
  {:else if block.type === 'snippet'}
    <div>
      {@render field('snip', m.ed_f_snippet(), m.ed_f_snippet_help())}
      <select id="{uid}-snip" class={sel} bind:value={block.snippet_uuid} onchange={onchange} aria-describedby="{uid}-snip-h">
        <option value="">{m.ed_choose()}</option>
        {#each refs.snippets as s (s.uuid)}<option value={s.uuid}>{s.display}</option>{/each}
      </select>
    </div>
  {:else if block.type === 'code'}
    <div class="w-40">{@render field('lang', m.ed_f_code_lang())}<Input id="{uid}-lang" bind:value={block.language} maxlength={30} /></div>
    <div>{@render field('code', m.ed_f_code())}<Textarea id="{uid}-code" bind:value={block.code} class="font-mono" rows={6} /></div>
  {:else if block.type === 'divider'}
    <p class="text-sm text-muted">{m.ed_f_divider()}</p>
  {:else if block.type === 'collection_list'}
    <div class="grid gap-3 sm:grid-cols-[1fr_7rem_10rem]">
      <div>
        {@render field('col', m.ed_f_collection(), m.ed_f_collection_help())}
        <select id="{uid}-col" class={sel} bind:value={block.collection} onchange={onchange} aria-describedby="{uid}-col-h" data-testid="block-collection">
          <option value="">{m.ed_choose()}</option>
          {#each siteCollections as c (c.code)}<option value={c.code}>{c.label}</option>{/each}
        </select>
      </div>
      <div>{@render field('lim', m.ed_f_collection_limit())}<Input id="{uid}-lim" type="number" min={1} max={50} value={String(block.limit)} oninput={(e) => block.type === 'collection_list' && ((block.limit = Math.max(1, Math.min(50, Number(e.currentTarget.value) || 1))), onchange())} /></div>
      <div>
        {@render field('cst', m.ed_f_collection_style())}
        <select id="{uid}-cst" class={sel} value={block.style ?? ''} onchange={(e) => block.type === 'collection_list' && ((block.style = (e.currentTarget.value || undefined) as typeof block.style), onchange())}>
          <option value="">{m.ed_f_collection_style_default()}</option>
          {#each LIST_STYLES as st (st)}<option value={st}>{t(`ed_style_${st}`)}</option>{/each}
        </select>
      </div>
    </div>
  {/if}
</div>
