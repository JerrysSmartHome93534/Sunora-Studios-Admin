<script lang="ts">
  // Trash for one site and locale: restore puts an item back at its old path; when that path is in use again the
  // API refuses (path_taken) and the reason is shown with what to do.
  import Button from '#lib/components/ui/Button.svelte';
  import Empty from '#lib/components/shell/Empty.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import Trash from '@lucide/svelte/icons/trash-2';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import { contentApi } from './content-api.ts';
  import { errorCode, errorText } from './errors.ts';
  import type { ItemSummary } from './types.ts';

  let { site, locale, kinds, collection = null }: { site: string; locale: string; kinds: readonly string[]; collection?: string | null } = $props();
  let items = $state<(ItemSummary & { deleted_at: string })[]>([]);
  let error = $state<string | null>(null);
  let problem = $state<{ uuid: string; text: string } | null>(null);
  async function load(): Promise<void> {
    try {
      items = (await contentApi.trashList({ site, locale, limit: 100 })).items.filter((i) => kinds.includes(i.kind) && (!collection || i.collection === collection));
      error = null;
    } catch (e) {
      error = errorText(e);
    }
  }
  $effect(() => {
    void [site, locale];
    void load();
  });
  async function restore(it: ItemSummary): Promise<void> {
    try {
      await contentApi.restore(it.uuid, it.row_version);
      problem = null;
      toasts.push(m.ed_restored({ title: it.title }), 'success');
      await load();
    } catch (e) {
      problem = { uuid: it.uuid, text: errorCode(e) === 'path_taken' ? m.ed_restore_path_taken({ path: it.path }) : errorText(e) };
    }
  }
</script>

{#if error}
  <LoadError detail={error} onretry={load} />
{:else if !items.length}
  <Empty icon={Trash} title={m.ed_trash_empty()} hint={m.ed_trash_hint()} />
{:else}
  <p class="mb-2 text-sm text-muted">{m.ed_trash_hint()}</p>
  <ul class="flex flex-col gap-2" data-testid="trash-list">
    {#each items as it (it.uuid)}
      <li class="rounded-card border border-line bg-surface p-3 text-sm" data-trash-item={it.uuid}>
        <div class="flex flex-wrap items-center gap-2">
          <span class="flex-1 font-medium text-strong">{it.title}<span class="ml-2 text-xs text-muted">{t(`ed_kind_${it.kind}`)} · {it.path}</span></span>
          <span class="text-xs text-muted">{m.ed_trashed_at({ when: new Date(it.deleted_at).toLocaleString(getLocale()) })}</span>
          <Button size="sm" variant="outline" onclick={() => restore(it)}>{m.ed_restore()}<span class="sr-only"> {it.title}</span></Button>
        </div>
        {#if problem?.uuid === it.uuid}<p class="mt-2 text-danger-text" role="alert">{problem.text}</p>{/if}
      </li>
    {/each}
  </ul>
{/if}
