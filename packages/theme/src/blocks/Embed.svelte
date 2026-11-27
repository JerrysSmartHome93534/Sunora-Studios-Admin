<script lang="ts">
  // Embed block (allow-listed providers only, checked by the block schema). `ctx.embeds = 'link'` draws a link card instead of a frame.
  import { embedSrc, type ThemeContext } from '../types.ts';
  let { provider, url, title = '', ctx }: { provider: string; url: string; title?: string; ctx: ThemeContext } = $props();
  const src = $derived(embedSrc(provider, url));
</script>

{#if ctx.embeds === 'iframe' && src}
  <div class="t-embed"><iframe {src} title={title || provider} loading="lazy" allow="encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>
{:else}
  <p class="t-embed-link"><a href={url} rel="noopener noreferrer">{title || url}</a> <span>({provider})</span></p>
{/if}
