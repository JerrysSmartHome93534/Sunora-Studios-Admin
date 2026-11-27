<script lang="ts">
  // Gallery block: a grid (or a horizontal scroll strip for `carousel`) of library images.
  import { placeholderImage, type ThemeContext } from '../types.ts';
  let { media_uuids, layout = 'grid', caption, ctx }: { media_uuids: string[]; layout?: 'grid' | 'carousel'; caption?: string; ctx: ThemeContext } = $props();
</script>

<figure class="t-gallery" data-layout={layout}>
  <ul>
    {#each media_uuids as m, i (m + i)}
      {@const alt = ctx.mediaAlt(m)}
      <li><img src={ctx.mediaUrl(m, 640) ?? placeholderImage(alt || 'Image')} {alt} loading="lazy" /></li>
    {/each}
  </ul>
  {#if caption}<figcaption>{caption}</figcaption>{/if}
</figure>
