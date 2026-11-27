<script lang="ts">
  // Choose an image from the media library (GET /api/media?kind=image). Shows file name and alt text; the library
  // screen owns uploads. `multiple` returns a list (gallery).
  import Dialog from '#lib/components/ui/Dialog.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import { m } from '#lib/i18n.ts';
  import { mediaUrl } from '#lib/media-url.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { contentApi } from './content-api.ts';
  import type { Refs } from './refs.svelte.ts';
  import type { MediaRow } from './types.ts';

  let { refs, value = '', label, onpick }: { refs: Refs; value?: string; label: string; onpick: (uuid: string) => void } = $props();
  let open = $state(false);
  let q = $state('');
  let rows = $state<MediaRow[]>([]);
  let error = $state('');
  const thumb = (r: MediaRow): string | null => mediaUrl(r, 640, session.data?.media_host ?? null);

  async function search(): Promise<void> {
    try {
      rows = await contentApi.media(q);
      error = '';
    } catch {
      error = m.ed_media_failed();
    }
  }
  function show(): void {
    rows = refs.media;
    open = true;
    if (!rows.length) void search();
  }
</script>

<div class="flex flex-wrap items-center gap-2">
  {#if value && refs.mediaRow(value) && thumb(refs.mediaRow(value)!)}<img src={thumb(refs.mediaRow(value)!)} alt="" class="size-10 rounded-card border border-line object-cover" data-testid="media-thumb" />{/if}
  <span class="text-sm text-fg" data-testid="media-value">{value ? refs.mediaName(value) : m.ed_media_none()}</span>
  <Button variant="outline" size="sm" onclick={show}>{value ? m.ed_media_change() : m.ed_media_pick()}<span class="sr-only">: {label}</span></Button>
  {#if value}<Button variant="ghost" size="sm" onclick={() => onpick('')}>{m.ed_remove()}<span class="sr-only">: {label}</span></Button>{/if}
</div>

<Dialog bind:open title={m.ed_media_title()} description={m.ed_media_hint()}>
  <form class="mb-3 flex gap-2" onsubmit={(e) => (e.preventDefault(), void search())}>
    <Input bind:value={q} aria-label={m.ed_search()} placeholder={m.ed_search()} />
    <Button type="submit" variant="outline">{m.ed_search()}</Button>
  </form>
  {#if error}<p role="alert" class="text-sm text-danger-text">{error}</p>{/if}
  {#if !rows.length}<p class="text-sm text-muted">{m.ed_media_empty()}</p>{/if}
  <ul class="grid gap-2 sm:grid-cols-2">
    {#each rows as r (r.media_uuid)}
      <li>
        <button type="button" class="flex w-full flex-col items-start rounded-card border border-line p-2 text-left text-sm hover:bg-surface-muted aria-pressed:border-ring" aria-pressed={r.media_uuid === value} onclick={() => ((open = false), onpick(r.media_uuid))}>
          {#if thumb(r)}<img src={thumb(r)} alt="" loading="lazy" class="mb-1 aspect-video w-full rounded-card object-cover" data-testid="media-option-thumb" />{/if}
          <span class="font-medium text-strong">{r.original_filename}</span>
          <span class="text-muted">{r.alt?.[refs.locale] || m.ed_media_no_alt()}</span>
          {#if r.width_px}<span class="text-xs text-muted">{r.width_px}×{r.height_px}</span>{/if}
        </button>
      </li>
    {/each}
  </ul>
</Dialog>
