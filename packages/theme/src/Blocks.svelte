<script lang="ts">
  // Renders a body (list of blocks). Columns and snippets recurse; `depth` stops a snippet from placing itself forever.
  import Blocks from './Blocks.svelte';
  import ButtonLink from './blocks/ButtonLink.svelte';
  import CollectionList from './CollectionList.svelte';
  import Code from './blocks/Code.svelte';
  import Embed from './blocks/Embed.svelte';
  import Form from './blocks/Form.svelte';
  import Gallery from './blocks/Gallery.svelte';
  import Heading from './blocks/Heading.svelte';
  import Image from './blocks/Image.svelte';
  import Quote from './blocks/Quote.svelte';
  import RichText from './blocks/RichText.svelte';
  import type { Block, ThemeContext } from './types.ts';

  let { blocks, ctx, depth = 0 }: { blocks: readonly Block[]; ctx: ThemeContext; depth?: number } = $props();
</script>

{#each blocks as b, i (b.id ?? i)}
  <div class="t-block" data-block={b.type}>
    {#if b.type === 'rich_text'}
      <RichText html={b.html} />
    {:else if b.type === 'heading'}
      <Heading level={b.level} text={b.text} />
    {:else if b.type === 'image'}
      <Image media_uuid={b.media_uuid} alt={b.alt} caption={b.caption} link_url={b.link_url} {ctx} />
    {:else if b.type === 'gallery'}
      <Gallery media_uuids={b.media_uuids} layout={b.layout} caption={b.caption} {ctx} />
    {:else if b.type === 'quote'}
      <Quote text={b.text} source={b.source} outlet={b.outlet} />
    {:else if b.type === 'embed'}
      <Embed provider={b.provider} url={b.url} title={b.title} {ctx} />
    {:else if b.type === 'button'}
      <ButtonLink label={b.label} url={b.url} style={b.style} />
    {:else if b.type === 'columns'}
      <div class="t-columns" style:--cols={b.columns.length}>
        {#each b.columns as c, j (j)}<div class="t-column"><Blocks blocks={c.blocks} {ctx} depth={depth + 1} /></div>{/each}
      </div>
    {:else if b.type === 'form'}
      <Form form_uuid={b.form_uuid} {ctx} />
    {:else if b.type === 'snippet'}
      {#if depth < 2 && ctx.snippets[b.snippet_uuid]}<Blocks blocks={ctx.snippets[b.snippet_uuid]!} {ctx} depth={depth + 1} />{/if}
    {:else if b.type === 'code'}
      <Code code={b.code} language={b.language} />
    {:else if b.type === 'divider'}
      <hr class="t-divider" />
    {:else if b.type === 'collection_list'}
      <CollectionList collection={ctx.collections[b.collection]} {ctx} limit={b.limit} style={b.style} />
    {/if}
  </div>
{/each}
