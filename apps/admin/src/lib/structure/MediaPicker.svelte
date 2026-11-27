<script lang="ts">
  import { untrack } from 'svelte';
  import ImageIcon from '@lucide/svelte/icons/image';
  import Button from '#lib/components/ui/Button.svelte';
  import Dialog from '#lib/components/ui/Dialog.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import { api } from '#lib/api.ts';
  import { m } from '#lib/i18n.ts';
  import { report } from './errors.ts';
  import type { MediaItem } from './types.ts';

  let { value = null, onchange, label }: { value?: string | null; onchange: (uuid: string | null) => void; label: string } = $props();
  let open = $state(false);
  let q = $state('');
  let items = $state<MediaItem[]>([]);
  let loading = $state(false);
  let names = $state<Record<string, string>>({});

  async function load(): Promise<void> {
    loading = true;
    try {
      const r = await api.get<{ items: MediaItem[] }>('/api/media', { kind: 'image', q: q.trim(), limit: 30 });
      items = r.items;
      for (const i of r.items) names[i.media_uuid] = i.original_filename;
    } catch (e) {
      report(e);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    if (open) untrack(() => void load());
  });
  const pick = (u: string | null): void => {
    onchange(u);
    open = false;
  };
</script>

<div class="flex flex-wrap items-center gap-2" data-testid="media-picker">
  <ImageIcon class="size-4 text-muted" aria-hidden="true" />
  <span class="text-sm text-fg" data-testid="media-name">{value ? (names[value] ?? value.slice(0, 8)) : m.sx_media_none()}</span>
  <Button variant="outline" size="sm" onclick={() => (open = true)}>{value ? m.sx_media_change() : m.sx_media_choose()}</Button>
  {#if value}<Button variant="ghost" size="sm" onclick={() => onchange(null)}>{m.sx_media_remove()}</Button>{/if}
</div>

<Dialog bind:open title={label}>
  <form
    class="mb-3 flex gap-2"
    onsubmit={(e) => {
      e.preventDefault();
      void load();
    }}
  >
    <Input bind:value={q} placeholder={m.sx_search()} aria-label={m.sx_search()} />
    <Button type="submit" variant="outline">{m.sx_search()}</Button>
  </form>
  {#if loading && !items.length}
    <div class="h-24 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
  {:else if !items.length}
    <p class="py-6 text-center text-muted">{m.sx_media_empty()}</p>
  {:else}
    <ul class="flex max-h-72 flex-col gap-1 overflow-y-auto">
      {#each items as i (i.media_uuid)}
        <li>
          <button type="button" class="flex w-full flex-col rounded-card px-3 py-2 text-left hover:bg-surface-muted" data-testid="media-option" onclick={() => pick(i.media_uuid)}>
            <span class="font-medium text-strong">{i.original_filename}</span>
            <span class="text-xs text-muted">{Object.values(i.alt)[0] ?? ''}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</Dialog>
