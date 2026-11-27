<script lang="ts">
  // Image block: responsive srcset from the media variants; the block's alt wins over the library's alt.
  import { safeUrl } from '@tpl/core/sanitize';
  import { placeholderImage, type ThemeContext } from '../types.ts';
  let { media_uuid, alt, caption, link_url, ctx }: { media_uuid: string; alt?: string; caption?: string; link_url?: string; ctx: ThemeContext } = $props();
  const text = $derived(alt || ctx.mediaAlt(media_uuid));
  const src = $derived(ctx.mediaUrl(media_uuid, 1280) ?? placeholderImage(text || 'Image'));
  const srcset = $derived(([640, 1280, 2400] as const).map((w) => [ctx.mediaUrl(media_uuid, w), w] as const).filter(([u]) => u).map(([u, w]) => `${u} ${w}w`).join(', '));
  const href = $derived(link_url ? safeUrl(link_url) : '');
</script>

<figure class="t-figure">
  {#if href}
    <a {href}><img {src} srcset={srcset || undefined} sizes="(max-width: 48rem) 100vw, 48rem" alt={text} loading="lazy" /></a>
  {:else}
    <img {src} srcset={srcset || undefined} sizes="(max-width: 48rem) 100vw, 48rem" alt={text} loading="lazy" />
  {/if}
  {#if caption}<figcaption>{caption}</figcaption>{/if}
</figure>
