<script lang="ts">
  import { onMount } from 'svelte';
  import Bars from '#lib/charts/Bars.svelte';
  import { fmtMs } from '#lib/charts/format.ts';
  import Kpi from '#lib/components/shell/Kpi.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Panel from '#lib/components/shell/Panel.svelte';
  import StatusBadge from '#lib/components/shell/StatusBadge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api } from '#lib/api.ts';
  import type { SitesReport } from '#lib/dashboard-types.ts';
  import { m, t } from '#lib/i18n.ts';
  import { Resource } from '#lib/stores/resource.svelte.ts';

  const report = new Resource<SitesReport>(() => api.get('/api/sites'));
  onMount(() => void report.load());
  const rows = $derived(report.data?.sites ?? []);
  const healthy = $derived(rows.filter((s) => s.health.ok).length);
  const withVisits = $derived(rows.filter((s) => s.visits_7d !== null));
  const asOf = $derived(report.loadedAt);
  const why = (e: string | undefined): string => (e ? t(`health_${e}`) : m.health_down());
</script>

<PageHead title={t('sec_sites')} lede={t('help_sites')}>
  {#snippet actions()}<Button variant="outline" size="sm" onclick={() => report.load()} disabled={report.loading}>{m.refresh()}</Button>{/snippet}
</PageHead>

{#if report.error && !report.data}
  <LoadError detail={report.error} onretry={() => report.load()} />
{:else}
  <div class="grid grid-cols-[repeat(auto-fill,minmax(min(14rem,45%),1fr))] gap-4" data-testid="kpi-grid">
    <Kpi label={m.kpi_sites_healthy()} value={report.data ? `${healthy} / ${rows.length}` : undefined} tone={report.data && healthy < rows.length ? 'danger' : 'ok'} source={m.src_health()} {asOf} state={report.data ? 'ok' : 'loading'} />
    <Kpi label={m.kpi_visits_7d()} value={report.data ? withVisits.reduce((a, s) => a + (s.visits_7d ?? 0), 0).toLocaleString() : undefined} source={m.src_analytics()} {asOf} state={report.data ? 'ok' : 'loading'} />
  </div>

  <div class="mt-6 flex flex-col gap-4">
    <Panel title={m.panel_sites()} source={m.src_health()} {asOf} id="sites">
      {#if report.data}
        <Table caption={m.panel_sites()}>
          <thead>
            <tr><th>{m.col_site()}</th><th>{m.col_status()}</th><th>{m.col_version()}</th><th class="text-right">{m.col_response()}</th><th>{m.col_locales()}</th><th class="text-right">{m.kpi_visits_7d()}</th><th class="text-right">{m.kpi_new_messages()}</th><th class="text-right">{m.kpi_signups_7d()}</th></tr>
          </thead>
          <tbody>
            {#each rows as s (s.site_code)}
              <tr data-site={s.site_code}>
                <td><strong class="text-strong">{s.site_code}</strong><br /><span class="text-xs text-muted">{s.host ?? ''}{s.synthetic ? ` · ${m.site_this_console()}` : ''}</span></td>
                <td><StatusBadge ok={s.health.ok} okText={m.health_ok()} badText={why(s.health.error)} /></td>
                <td class="font-mono text-xs">{s.health.version ?? '—'}</td>
                <td class="text-right tabular-nums">{s.synthetic ? '—' : fmtMs(s.health.ms)}</td>
                <td>{s.locales.join(', ') || '—'}</td>
                <td class="text-right tabular-nums">{s.visits_7d ?? '—'}</td>
                <td class="text-right tabular-nums">{s.new_messages ?? '—'}</td>
                <td class="text-right tabular-nums">{s.signups_7d ?? '—'}</td>
              </tr>
            {/each}
          </tbody>
        </Table>
      {:else}
        <div class="h-32 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
      {/if}
    </Panel>

    {#if report.data && withVisits.length}
      <Panel title={m.panel_site_visits()} source={m.src_analytics()} {asOf} id="site-visits">
        <Bars
          categories={withVisits.map((s) => s.site_code)}
          series={[{ name: m.series_visits(), values: withVisits.map((s) => s.visits_7d ?? 0) }]}
          height={200}
          label={m.chart_site_visits_label({ count: withVisits.length })}
          table={{ caption: m.panel_site_visits(), columns: [m.col_site(), m.series_visits()], rows: withVisits.map((s) => [s.site_code, s.visits_7d ?? 0]) }}
        />
      </Panel>
    {/if}
  </div>
{/if}
