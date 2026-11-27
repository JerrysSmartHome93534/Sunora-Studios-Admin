<script lang="ts">
  import { onMount } from 'svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Panel from '#lib/components/shell/Panel.svelte';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { fmtDateTime } from '#lib/charts/format.ts';
  import type { Paged, ReleaseRow } from '#lib/dashboard-types.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';

  const locale = getLocale();
  let items = $state<ReleaseRow[]>([]);
  let next = $state<string | null>(null);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let loadedAt = $state<string | null>(null);

  async function load(more = false): Promise<void> {
    loading = true;
    error = null;
    try {
      const r = await api.get<Paged<ReleaseRow>>('/api/releases', { limit: 25, cursor: more ? next : null });
      items = more ? [...items, ...r.items] : r.items;
      next = r.next_cursor;
      loadedAt = new Date().toISOString();
    } catch (e) {
      if (!(e instanceof SessionEndedError)) error = e instanceof ApiError ? e.code : 'network';
    } finally {
      loading = false;
    }
  }
  onMount(() => void load());
</script>

<PageHead title={t('sec_releases')} lede={t('help_releases')} />

{#if error && !items.length}
  <LoadError detail={error} onretry={() => load()} />
{:else}
  <Panel title={m.panel_releases()} source={m.src_releases()} asOf={loadedAt} id="releases">
    {#if loading && !items.length}
      <div class="h-32 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
    {:else if !items.length}
      <p class="py-6 text-center text-muted">{m.empty_releases()}</p>
    {:else}
      <Table caption={m.panel_releases()}>
        <thead><tr><th>{m.col_deployed()}</th><th>{m.col_worker()}</th><th>{m.col_version()}</th><th>{m.col_commit()}</th><th>{m.col_by()}</th><th>{m.col_notes()}</th></tr></thead>
        <tbody>
          {#each items as r, i (r.release_key)}
            <tr>
              <td class="whitespace-nowrap">{fmtDateTime(r.deployed_at_utc, locale)}{#if i === 0}<Badge tone="ok" class="ml-2">{m.release_latest()}</Badge>{/if}</td>
              <td>{r.worker_code}</td>
              <td class="font-mono text-xs text-strong">{r.version_text}</td>
              <td class="font-mono text-xs">{r.git_sha.slice(0, 7)}</td>
              <td>{r.deployed_by}</td>
              <td class="max-w-xs text-muted">{r.notes || '—'}</td>
            </tr>
          {/each}
        </tbody>
      </Table>
      {#if next}<div><Button variant="outline" size="sm" onclick={() => load(true)} disabled={loading}>{m.load_more()}</Button></div>{/if}
    {/if}
  </Panel>
{/if}
