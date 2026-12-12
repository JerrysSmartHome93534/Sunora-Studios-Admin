<script lang="ts">
  import ChartLine from '@lucide/svelte/icons/chart-line';
  import Bars from '#lib/charts/Bars.svelte';
  import { alignPrevious, dataAsOf, longDay, shortDay, sourceState, trend } from '#lib/charts/format.ts';
  import Line from '#lib/charts/Line.svelte';
  import Empty from '#lib/components/shell/Empty.svelte';
  import Kpi from '#lib/components/shell/Kpi.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Panel from '#lib/components/shell/Panel.svelte';
  import RangeTabs from '#lib/components/shell/RangeTabs.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api } from '#lib/api.ts';
  import type { AnalyticsReport } from '#lib/dashboard-types.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { Resource } from '#lib/stores/resource.svelte.ts';

  const locale = getLocale();
  let range = $state('30');
  let metric = $state('visits');
  const report = new Resource<AnalyticsReport, { range: string; site: string }>((a) => api.get('/api/analytics', a));
  $effect(() => {
    void report.load({ range, site: context.site });
  });

  const now = new Date();
  const r = $derived(report.data);
  const days = $derived(r?.range ?? Number(range));
  const st = $derived(sourceState({ hasData: !!r, loading: report.loading, error: report.error, configured: r?.configured ?? false, hasRows: !!r?.data_through, lastGood: r?.refreshed_at ?? null, now }));
  const asOf = $derived(r ? dataAsOf(r.refreshed_at, r.data_through) : null);
  const pick = $derived((row: { views: number | null; visits: number | null }) => (metric === 'views' ? row.views : row.visits));
  const aligned = $derived(r ? alignPrevious(r.daily, r.prev_daily, pick) : null);
  const metricName = $derived(metric === 'views' ? m.series_views() : m.series_visits());
  const refs = $derived((r?.sources ?? []).slice(0, 10));
  const showBySite = $derived(!!r && !context.site && r.by_site.length > 1);
  const src = $derived(m.src_analytics());
  const siteLabel = $derived(context.site || m.site_all());
</script>

<PageHead title={t('sec_analytics')} lede={t('help_analytics')}>
  {#snippet actions()}
    <RangeTabs bind:value={range} label={m.range_label()} options={[{ value: '7', label: m.range_days({ days: 7 }) }, { value: '30', label: m.range_days({ days: 30 }) }, { value: '90', label: m.range_days({ days: 90 }) }]} />
  {/snippet}
</PageHead>

<p class="-mt-3 mb-4 text-sm text-muted" data-testid="analytics-scope">{m.scope_site({ site: siteLabel })}</p>

{#if report.error && !r}
  <LoadError detail={report.error} onretry={() => report.load({ range, site: context.site })} />
{:else if st.state === 'not_configured'}
  <Empty icon={ChartLine} title={m.kpi_not_configured()} hint={m.analytics_not_configured()} />
{:else}
  {#if r && !r.configured}
    <p role="note" class="mb-4 rounded-card bg-warn-soft px-3 py-2 text-sm text-warn" data-testid="analytics-stored-note">{m.analytics_stored_only()}</p>
  {:else if st.state === 'paused'}
    <p role="note" class="mb-4 rounded-card bg-warn-soft px-3 py-2 text-sm text-warn" data-testid="analytics-paused">{st.pausedAt ? m.kpi_paused({ time: new Date(st.pausedAt).toLocaleString(locale) }) : m.kpi_paused_unknown()}</p>
  {/if}

  <div class="grid grid-cols-[repeat(auto-fill,minmax(min(14rem,45%),1fr))] gap-4" data-testid="kpi-grid">
    <Kpi label={m.kpi_views()} value={r?.totals.views.toLocaleString()} trend={r ? trend(r.totals.views, r.prev_totals.views, 'up') : null} trendLabel={m.vs_prev({ days })} source={src} {asOf} state={r ? 'ok' : 'loading'} />
    <Kpi label={m.kpi_visits()} value={r?.totals.visits.toLocaleString()} trend={r ? trend(r.totals.visits, r.prev_totals.visits, 'up') : null} trendLabel={m.vs_prev({ days })} source={src} {asOf} state={r ? 'ok' : 'loading'} />
    <Kpi label={m.kpi_prev_visits()} value={r?.prev_totals.visits.toLocaleString()} hint={r ? `${longDay(r.prev_daily[0]?.date ?? '', locale)} – ${longDay(r.prev_daily.at(-1)?.date ?? '', locale)}` : undefined} source={src} {asOf} state={r ? 'ok' : 'loading'} />
  </div>

  <div class="mt-6 flex flex-col gap-4">
    <Panel title={m.panel_daily({ metric: metricName })} source={src} {asOf} id="daily">
      {#snippet actions()}
        <RangeTabs bind:value={metric} label={m.metric_label()} options={[{ value: 'visits', label: m.series_visits() }, { value: 'views', label: m.series_views() }]} />
      {/snippet}
      {#if aligned && r}
        <Line
          x={aligned.x}
          series={[
            { name: metricName, values: aligned.current },
            { name: m.series_previous(), values: aligned.previous, previous: true },
          ]}
          fmtX={(s) => shortDay(s, locale)}
          fmtTip={(s) => longDay(s, locale)}
          height={280}
          label={m.chart_daily_label({ metric: metricName, days, total: metric === 'views' ? r.totals.views : r.totals.visits, prev: metric === 'views' ? r.prev_totals.views : r.prev_totals.visits })}
          table={{ caption: m.panel_daily({ metric: metricName }), columns: [m.col_date(), metricName, m.series_previous()], rows: aligned.x.map((x, i) => [x, aligned.current[i] ?? null, aligned.previous[i] ?? null]) }}
        />
      {:else}
        <div class="h-64 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
      {/if}
    </Panel>

    <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title={m.panel_referrers()} source={src} {asOf} id="referrers">
        {#if r && refs.length}
          <Bars
            horizontal
            categories={refs.map((x) => (x.referer_host === '(direct)' ? m.ref_direct() : x.referer_host))}
            series={[{ name: m.series_visits(), values: refs.map((x) => x.visits) }]}
            height={Math.max(160, refs.length * 34 + 16)}
            label={m.chart_referrers_label({ count: refs.length })}
            table={{ caption: m.panel_referrers(), columns: [m.col_referrer(), m.series_visits(), m.col_share()], rows: refs.map((x) => [x.referer_host, x.visits, `${Math.round(x.share * 100)}%`]) }}
          />
        {:else if r}
          <p class="py-6 text-center text-muted">{m.empty_none()}</p>
        {:else}
          <div class="h-40 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
        {/if}
      </Panel>

      <Panel title={m.panel_top_pages()} source={src} {asOf} id="top-pages">
        {#if r && r.top_pages.length}
          <Table caption={m.panel_top_pages()}>
            <thead><tr><th>{m.col_page()}</th>{#if !context.site}<th>{m.col_site()}</th>{/if}<th class="text-right">{m.series_views()}</th><th class="text-right">{m.series_visits()}</th></tr></thead>
            <tbody>
              {#each r.top_pages as p (`${p.site}${p.path}`)}
                <tr><td class="font-mono text-xs break-all text-strong">{p.path}</td>{#if !context.site}<td>{p.site}</td>{/if}<td class="text-right tabular-nums">{p.views.toLocaleString()}</td><td class="text-right tabular-nums">{p.visits.toLocaleString()}</td></tr>
              {/each}
            </tbody>
          </Table>
        {:else if r}
          <p class="py-6 text-center text-muted">{m.empty_none()}</p>
        {:else}
          <div class="h-40 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
        {/if}
      </Panel>
    </div>

    {#if showBySite && r}
      <Panel title={m.panel_by_site()} source={src} {asOf} id="by-site">
        <Table caption={m.panel_by_site()}>
          <thead><tr><th>{m.col_site()}</th><th class="text-right">{m.series_views()}</th><th class="text-right">{m.series_visits()}</th><th class="text-right">{m.series_previous()}</th></tr></thead>
          <tbody>
            {#each r.by_site as s (s.site)}
              <tr><td class="font-semibold text-strong">{s.site}</td><td class="text-right tabular-nums">{s.views.toLocaleString()}</td><td class="text-right tabular-nums">{s.visits.toLocaleString()}</td><td class="text-right tabular-nums">{s.prev_visits.toLocaleString()}</td></tr>
            {/each}
          </tbody>
        </Table>
      </Panel>
    {/if}
  </div>
{/if}
