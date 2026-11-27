<script lang="ts">
  import { onMount } from 'svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Panel from '#lib/components/shell/Panel.svelte';
  import StatusBadge from '#lib/components/shell/StatusBadge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { fmtDateTime } from '#lib/charts/format.ts';
  import type { JobRunRow, JobsReport } from '#lib/dashboard-types.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { session } from '#lib/stores/session.svelte.ts';

  const locale = getLocale();
  let registered = $state<JobsReport['registered']>([]);
  let items = $state<JobRunRow[]>([]);
  let next = $state<string | null>(null);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let loadedAt = $state<string | null>(null);

  async function load(more = false): Promise<void> {
    loading = true;
    error = null;
    try {
      const r = await api.get<JobsReport>('/api/jobs', { limit: 25, cursor: more ? next : null });
      registered = r.registered;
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
  const seconds = (r: JobRunRow): string => (r.finished_at_utc ? `${Math.max(0, Math.round((Date.parse(r.finished_at_utc) - Date.parse(r.started_at_utc)) / 100) / 10)} s` : '—');
</script>

<PageHead title={t('sec_jobs')} lede={t('help_jobs')} />

{#if session.data && session.data.cron === null}
  <p class="mb-4 rounded-card border border-line bg-warn-soft px-4 py-3 text-sm text-strong" role="status" data-testid="no-cron">{m.jobs_no_cron()}</p>
{/if}

{#if error && !items.length}
  <LoadError detail={error} onretry={() => load()} />
{:else}
  <div class="flex flex-col gap-4">
    <Panel title={m.panel_jobs_registered()} source={m.src_jobs()} asOf={loadedAt} id="jobs-registered">
      {#if registered.length}
        <ul class="flex flex-wrap gap-2 text-sm" data-testid="registered-jobs">
          {#each registered as j (j.job)}<li class="rounded-pill bg-surface-muted px-3 py-1"><span class="font-mono text-xs text-strong">{j.job}</span> <span class="text-muted">{j.when}</span></li>{/each}
        </ul>
      {:else if !loading}
        <p class="py-4 text-center text-muted">{m.empty_none()}</p>
      {/if}
    </Panel>

    <Panel title={m.panel_jobs_runs()} source={m.src_jobs()} asOf={loadedAt} id="jobs-runs">
      {#if loading && !items.length}
        <div class="h-32 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
      {:else if !items.length}
        <p class="py-6 text-center text-muted">{m.empty_jobs()}</p>
      {:else}
        <Table caption={m.panel_jobs_runs()}>
          <thead><tr><th>{m.col_started()}</th><th>{m.col_job()}</th><th>{m.col_status()}</th><th class="text-right">{m.col_rows()}</th><th class="text-right">{m.col_duration()}</th><th>{m.col_detail()}</th></tr></thead>
          <tbody>
            {#each items as r (r.job_run_key)}
              <tr>
                <td class="whitespace-nowrap">{fmtDateTime(r.started_at_utc, locale)}</td>
                <td class="font-mono text-xs text-strong">{r.job_code}</td>
                <td><StatusBadge ok={r.status_code !== 'error'} okText={r.status_code} badText={r.status_code} /></td>
                <td class="text-right tabular-nums">{r.rows_written}</td>
                <td class="text-right tabular-nums">{seconds(r)}</td>
                <td class="max-w-sm text-muted">{r.detail_text || '—'}</td>
              </tr>
            {/each}
          </tbody>
        </Table>
        {#if next}<div><Button variant="outline" size="sm" onclick={() => load(true)} disabled={loading}>{m.load_more()}</Button></div>{/if}
      {/if}
    </Panel>
  </div>
{/if}
