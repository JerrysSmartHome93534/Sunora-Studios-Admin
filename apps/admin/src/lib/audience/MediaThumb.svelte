<script lang="ts">
  import FileText from '@lucide/svelte/icons/file-text';
  import { mediaUrl } from '#lib/media-url.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { cn } from '#lib/utils.ts';
  import type { MediaEntry } from './types.ts';

  /** The picture of a media item (640 px variant), or a document icon. `alt` is the text for the image, '' when a caption sits beside it. */
  let { item, alt = '', width = 640, class: cls = '' }: { item: MediaEntry; alt?: string; width?: number; class?: string } = $props();
  const src = $derived(item.kind === 'image' ? mediaUrl(item, width, session.data?.media_host ?? null) : null);
</script>

{#if src}
  <img {src} {alt} loading="lazy" class={cn('size-full object-cover', cls)} data-testid="media-img" data-media={item.media_uuid} />
{:else}
  <span class={cn('flex size-full items-center justify-center bg-surface-muted text-muted', cls)}><FileText class="size-8" aria-hidden="true" /></span>
{/if}
