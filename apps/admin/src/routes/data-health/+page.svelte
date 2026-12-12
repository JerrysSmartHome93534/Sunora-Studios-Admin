<script lang="ts">
  import { onMount } from 'svelte';
  import Bars from '#lib/charts/Bars.svelte';
  import { compact, longDay, shortDay } from '#lib/charts/format.ts';
  import Line from '#lib/charts/Line.svelte';
  import Kpi from '#lib/components/shell/Kpi.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Panel from '#lib/components/shell/Panel.svelte';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api } from '#lib/api.ts';
  import { fmtDateTime } from '#lib/charts/format.ts';
  import type { DataHealth } from '#lib/dashboard-types.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { Resource } from '#lib/stores/resource.svelte.ts';

  const locale = getLocale();
  const report = new Resource<DataHealth>(() => api.get('/api/data-health'));
  onMount(() => void report.load());
  const r = $derived(report.data);
  const src = $derived(m.src_data_health());
  const biggest = $derived([...(r?.tables ?? [])].sort((a, b) => b.row_count - a.row_count).slice(0, 15));
  const totalRows = $derived((r?.tables ?? []).reduce((a, x) => a + x.row_count, 0));

  // Table growth: the largest tables that have at least two nightly snapshots, one line each (up to 4).
  const growth = $derived.by(() => {
    if (!r) return null;
    const names = Object.keys(r.trend)
      .filter((k) => (r.trend[k]?.length ?? 0) >= 2)
      .sort((a, b) => (r.tables.find((x) => x.table === b)?.row_count ?? 0) - (r.tables.find((x) => x.table === a)?.row_count ?? 0))
      .slice(0, 4);
    const dates = [...new Set(names.flatMap((k) => r.trend[k]!.map((p) => p.date)))].sort();
    return { dates, series: names.map((k) => ({ name: k, values: dates.map((d) => r.trend[k]!.find((p) => p.date === d)?.row_count ?? null) })) };
  });
</script>

<PageHead title={t('sec_data_health')} lede={t('help_data_health')} />

{#if report.error && !r}
  <LoadError detail={report.error} onretry={() => report.load()} />
{:else}
  <div class="grid grid-cols-[repeat(auto-fill,minmax(min(14rem,45%),1fr))] gap-4" data-testid="kpi-grid">
    <Kpi label={m.kpi_tables()} value={r?.tables.length} source={src} asOf={r?.generated_at} state={r ? 'ok' : 'loading'} />
    <Kpi label={m.kpi_total_rows()} value={r ? compact(totalRows) : undefined} source={src} asOf={r?.generated_at} state={r ? 'ok' : 'loading'} />
    <Kpi label={m.kpi_job_failures()} value={r?.job_failures_7d.length} tone={r?.job_failures_7d.length ? 'danger' : 'ok'} source={src} asOf={r?.generated_at} state={r ? 'ok' : 'loading'} />
    <Kpi label={m.kpi_rollup_gaps()} value={r?.analytics_gaps.length} tone={r?.analytics_gaps.length ? 'warn' : 'ok'} source={src} asOf={r?.generated_at} state={r ? 'ok' : 'loading'} />
  </div>

  <div class="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
    <Panel title={m.panel_row_counts()} source={src} asOf={r?.generated_at} id="row-counts">
      {#if r && biggest.length}
        <Bars
          horizontal
          categories={biggest.map((x) => x.table)}
          series={[{ name: m.col_rows(), values: biggest.map((x) => x.row_count) }]}
          height={Math.max(180, biggest.length * 30 + 16)}
          label={m.chart_rows_label({ count: biggest.length })}
          table={{ caption: m.panel_row_counts(), columns: [m.col_table(), m.col_rows(), m.col_change()], rows: biggest.map((x) => [x.table, x.row_count, x.delta ?? '—']) }}
        />
      {:else if r}<p class="py-6 text-center text-muted">{m.empty_none()}</p>{:else}<div class="h-52 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>{/if}
    </Panel>

    <Panel title={m.panel_growth()} source={src} asOf={r?.generated_at} id="growth">
      {#if r && growth && growth.series.length}
        <Line
          x={growth.dates}
          series={growth.series}
          fmtX={(s) => shortDay(s, locale)}
          fmtTip={(s) => longDay(s, locale)}
          label={m.chart_growth_label({ count: growth.series.length, days: growth.dates.length })}
          table={{ caption: m.panel_growth(), columns: [m.col_date(), ...growth.series.map((s) => s.name)], rows: growth.dates.map((d, i) => [d, ...growth.series.map((s) => s.values[i] ?? '—')]) }}
        />
      {:else if r}<p class="py-6 text-center text-muted" data-testid="growth-empty">{m.empty_growth()}</p>{:else}<div class="h-52 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>{/if}
    </Panel>

    <Panel title={m.panel_job_failures()} source={src} asOf={r?.generated_at} id="job-failures">
      {#if r && r.job_failures_7d.length}
        <Table caption={m.panel_job_failures()}>
          <thead><tr><th>{m.col_started()}</th><th>{m.col_job()}</th><th>{m.col_detail()}</th></tr></thead>
          <tbody>
            {#each r.job_failures_7d as f (f.job_run_key)}
              <tr><td class="whitespace-nowrap">{fmtDateTime(f.started_at_utc, locale)}</td><td class="font-mono text-xs text-strong">{f.job_code}</td><td class="text-muted">{f.detail_text || '—'}</td></tr>
            {/each}
          </tbody>
        </Table>
      {:else if r}<p class="py-6 text-center text-ok" data-testid="no-failures">{m.empty_failures()}</p>{:else}<div class="h-24 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>{/if}
    </Panel>

    <Panel title={m.panel_rollup_gaps()} source={src} asOf={r?.generated_at} id="rollup-gaps">
      {#if r && r.analytics_gaps.length}
        <p class="text-sm text-muted">{m.rollup_gaps_hint({ count: r.analytics_gaps.length })}</p>
        <ul class="flex flex-wrap gap-2" data-testid="gap-list">
          {#each r.analytics_gaps as g (g)}<li><Badge tone="warn">{longDay(g, locale)}</Badge></li>{/each}
        </ul>
      {:else if r}<p class="py-6 text-center text-ok">{m.empty_gaps()}</p>{:else}<div class="h-24 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>{/if}
    </Panel>
  </div>
{/if}
