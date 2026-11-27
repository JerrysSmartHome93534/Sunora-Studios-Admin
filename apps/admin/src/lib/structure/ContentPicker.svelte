<script lang="ts">
  import Button from '#lib/components/ui/Button.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import { api } from '#lib/api.ts';
  import { m } from '#lib/i18n.ts';
  import { report } from './errors.ts';
  import type { SearchHit as Hit } from './types.ts';

  let { site, locale, kinds, onpick }: { site: string; locale: string; kinds?: readonly string[]; onpick: (h: Hit) => void } = $props();
  let q = $state('');
  let hits = $state<Hit[]>([]);
  let searched = $state(false);
  let loading = $state(false);

  async function search(): Promise<void> {
    if (q.trim().length < 2) return;
    loading = true;
    try {
      const r = await api.get<{ results: Hit[] }>('/api/search', { q: q.trim(), site, locale, limit: 20 });
      hits = kinds ? r.results.filter((h) => kinds.includes(h.kind)) : r.results;
      searched = true;
    } catch (e) {
      report(e);
    } finally {
      loading = false;
    }
  }
</script>

<div class="flex flex-col gap-2" data-testid="content-picker">
  <form
    class="flex gap-2"
    onsubmit={(e) => {
      e.preventDefault();
      void search();
    }}
  >
    <Input bind:value={q} placeholder={m.sx_pick_search()} aria-label={m.sx_pick_search()} data-testid="content-q" />
    <Button type="submit" variant="outline" disabled={loading || q.trim().length < 2}>{m.sx_search()}</Button>
  </form>
  {#if searched && !hits.length}<p class="text-sm text-muted">{m.sx_pick_none()}</p>{/if}
  {#if hits.length}
    <ul class="flex max-h-48 flex-col gap-1 overflow-y-auto" data-testid="content-hits">
      {#each hits as h (h.uuid)}
        <li>
          <button type="button" class="flex w-full justify-between gap-3 rounded-card px-3 py-2 text-left hover:bg-surface-muted" onclick={() => onpick(h)}>
            <span class="font-medium text-strong">{h.title}</span><span class="text-xs text-muted">{h.path}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>
