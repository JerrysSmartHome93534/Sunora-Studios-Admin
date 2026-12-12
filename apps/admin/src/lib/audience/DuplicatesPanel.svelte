<script lang="ts">
  import { untrack } from 'svelte';
  import GitMerge from '@lucide/svelte/icons/git-merge';
  import Empty from '#lib/components/shell/Empty.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Select from '#lib/components/ui/Select.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { m, t } from '#lib/i18n.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import { report } from '#lib/structure/errors.ts';
  import type { DuplicateRow } from './types.ts';

  /** The match queue: pairs that look like the same person. Merge keeps one person and moves the other's identities onto them. */
  let { onopen, onchanged }: { onopen: (uuid: string) => void; onchanged: () => void } = $props();
  let status = $state('open');
  let items = $state<DuplicateRow[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let busy = $state(false);
  const options = $derived(['open', 'merged', 'kept_separate'].map((v) => ({ value: v, label: t(`au_dup_${v}`) })));

  async function load(): Promise<void> {
    loading = true;
    error = null;
    try {
      items = (await api.get<{ items: DuplicateRow[] }>('/api/contacts/duplicates', { status })).items;
    } catch (e) {
      if (!(e instanceof SessionEndedError)) error = e instanceof ApiError ? e.code : 'network';
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    void status;
    untrack(() => void load());
  });

  async function decide(d: DuplicateRow, how: 'a' | 'b' | 'keep'): Promise<void> {
    busy = true;
    try {
      // survivor 'a' keeps contact A and merges B into it, so the row version needed is the loser's.
      const body = how === 'keep' ? { decision: 'keep' } : { decision: 'merge', survivor: how, row_version: how === 'a' ? d.b_row_version : d.a_row_version };
      await api.post(`/api/contacts/duplicates/${d.uuid}/decide`, body);
      toasts.push(how === 'keep' ? m.au_dup_kept() : m.au_dup_did_merge(), 'success');
      await load();
      onchanged();
    } catch (e) {
      report(e);
      await load();
    } finally {
      busy = false;
    }
  }
</script>

<div class="flex flex-col gap-3" data-testid="duplicates">
  <div class="flex flex-wrap items-center gap-2">
    <Select bind:value={status} {options} label={m.au_dup_status()} />
    <p class="text-sm text-muted">{m.au_dup_help()}</p>
  </div>
  {#if error && !items.length}
    <LoadError detail={error} onretry={load} />
  {:else if loading && !items.length}
    <div class="h-24 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
  {:else if !items.length}
    <Empty icon={GitMerge} title={m.au_dup_empty()} hint={m.au_dup_empty_hint()} />
  {:else}
    <ul class="flex flex-col gap-3">
      {#each items as d (d.uuid)}
        <li class="flex flex-col gap-3 rounded-card border border-line bg-surface p-4" data-testid="dup-row" data-uuid={d.uuid}>
          <p class="text-xs text-muted">{m.au_dup_reason({ reason: t(`au_dupreason_${d.reason}`), score: Math.round(d.score * 100) })}</p>
          <div class="grid gap-3 sm:grid-cols-2">
            {#each [{ k: 'a', name: d.a_name, uuid: d.a_uuid }, { k: 'b', name: d.b_name, uuid: d.b_uuid }] as side (side.k)}
              <div class="flex min-w-0 flex-col gap-2 rounded-card border border-line p-3">
                <button type="button" class="truncate text-left font-medium text-accent underline" onclick={() => onopen(side.uuid)} title={side.name || m.au_unnamed()} data-testid="dup-open-{side.k}">{side.name || m.au_unnamed()}</button>
                {#if d.status === 'open'}
                  <Button size="sm" disabled={busy} onclick={() => void decide(d, side.k as 'a' | 'b')} data-testid="dup-merge-{side.k}">{m.au_dup_keep_this()}</Button>
                {/if}
              </div>
            {/each}
          </div>
          {#if d.status === 'open'}
            <div><Button variant="outline" size="sm" disabled={busy} onclick={() => void decide(d, 'keep')} data-testid="dup-keep">{m.au_dup_keep_both()}</Button></div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>
