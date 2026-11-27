<script lang="ts">
  import Gauge from '@lucide/svelte/icons/gauge';
  import Bars from '#lib/charts/Bars.svelte';
  import Donut from '#lib/charts/Donut.svelte';
  import { dataAsOf, fmtMs, longDay, shortDay, sourceState, topWithOther, VITAL_THRESHOLDS, vitalRating, type VitalMetric } from '#lib/charts/format.ts';
  import Line from '#lib/charts/Line.svelte';
  import Empty from '#lib/components/shell/Empty.svelte';
  import Kpi from '#lib/components/shell/Kpi.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Panel from '#lib/components/shell/Panel.svelte';
  import RangeTabs from '#lib/components/shell/RangeTabs.svelte';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api } from '#lib/api.ts';
  import type { VisitorsReport } from '#lib/dashboard-types.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { Resource } from '#lib/stores/resource.svelte.ts';

  const locale = getLocale();
  let range = $state('30');
  const report = new Resource<VisitorsReport, { range: string; site: string }>((a) => api.get('/api/analytics/visitors', a));
  $effect(() => {
    void report.load({ range, site: context.site });
  });

  const now = new Date();
  const r = $derived(report.data);
  const st = $derived(sourceState({ hasData: !!r, loading: report.loading, error: report.error, configured: r?.configured ?? false, hasRows: (r?.views ?? 0) > 0, lastGood: r?.refreshed_at ?? null, now }));
  const src = $derived(m.src_vitals());
  const asOf = $derived(r ? dataAsOf(r.refreshed_at, r.data_through) : null);
  const tone = { good: 'ok', needs_work: 'warn', poor: 'danger' } as const;
  const METRICS: VitalMetric[] = ['lcp', 'inp', 'cls'];
  const fmt = (metric: VitalMetric, v: number | null | undefined): string => (v === null || v === undefined ? '—' : metric === 'cls' ? String(v) : fmtMs(v));
  const edge = (metric: VitalMetric): string => {
    const [g, p] = VITAL_THRESHOLDS[metric];
    return m.vital_edges({ good: fmt(metric, g), poor: fmt(metric, p) });
  };
  const dim = (code: string, keep: number) => topWithOther((r?.dimensions[code] ?? []).map((x) => ({ label: x.value, value: x.views })), keep, m.dim_other());
  const device = $derived(dim('device', 5));
  const os = $derived(dim('os', 5));
  const browser = $derived(dim('browser', 6));
  const country = $derived(dim('country', 8));
  const lcpDays = $derived((r?.daily ?? []).filter((d) => d.lcp_p75_ms !== null));
  const dimTable = (caption: string, rows: { label: string; value: number }[]) => ({ caption, columns: [m.col_value(), m.series_views()], rows: rows.map((x) => [x.label, x.value]) });
</script>

<PageHead title={t('sec_visits')} lede={t('help_visits')}>
  {#snippet actions()}
    <RangeTabs bind:value={range} label={m.range_label()} options={[{ value: '7', label: m.range_days({ days: 7 }) }, { value: '30', label: m.range_days({ days: 30 }) }, { value: '90', label: m.range_days({ days: 90 }) }]} />
  {/snippet}
</PageHead>
<p class="-mt-3 mb-4 text-sm text-muted">{m.scope_site({ site: context.site || m.site_all() })}</p>

{#if report.error && !r}
  <LoadError detail={report.error} onretry={() => report.load({ range, site: context.site })} />
{:else if st.state === 'not_configured'}
  <Empty icon={Gauge} title={m.kpi_not_configured()} hint={m.visits_not_configured()} />
{:else}
  {#if r && !r.configured}
    <p role="note" class="mb-4 rounded-card bg-warn-soft px-3 py-2 text-sm text-warn" data-testid="visits-stored-note">{m.analytics_stored_only()}</p>
  {/if}

  <div class="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-4" data-testid="kpi-grid">
    {#each METRICS as metric (metric)}
      {@const v = r?.vitals[metric]}
      {@const rating = vitalRating(metric, v?.p75)}
      <Kpi label={t(`vital_${metric}`)} value={fmt(metric, v?.p75)} hint={edge(metric)} source={src} {asOf} state={r ? 'ok' : 'loading'}>
        {#if rating}
          <Badge tone={tone[rating]} class="mt-1 w-fit" data-testid="rating-{metric}" data-rating={rating}>{t(`rating_${rating}`)}</Badge>
        {:else if r}
          <p class="text-sm text-muted">{m.rating_none()}</p>
        {/if}
      </Kpi>
    {/each}
  </div>

  <div class="mt-6 flex flex-col gap-4">
    <Panel title={m.panel_lcp_daily()} source={src} {asOf} id="lcp-daily">
      {#if r && lcpDays.length}
        <Line
          x={lcpDays.map((d) => d.date)}
          series={[{ name: m.vital_lcp(), values: lcpDays.map((d) => Math.round(d.lcp_p75_ms ?? 0)) }]}
          fmtX={(s) => shortDay(s, locale)}
          fmtTip={(s) => longDay(s, locale)}
          label={m.chart_lcp_label({ days: lcpDays.length })}
          table={{ caption: m.panel_lcp_daily(), columns: [m.col_date(), `${m.vital_lcp()} (ms)`], rows: lcpDays.map((d) => [d.date, Math.round(d.lcp_p75_ms ?? 0)]) }}
        />
      {:else if r}
        <p class="py-6 text-center text-muted">{m.empty_none()}</p>
      {:else}
        <div class="h-60 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
      {/if}
    </Panel>

    <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title={m.dim_device()} source={src} {asOf} id="dim-device">
        {#if r && device.length}
          <Donut items={device.map((x) => ({ name: x.label, value: x.value }))} otherName={m.dim_other()} label={m.chart_dim_label({ dim: m.dim_device(), count: device.length })} table={dimTable(m.dim_device(), device)} />
        {:else if r}<p class="py-6 text-center text-muted">{m.empty_none()}</p>{:else}<div class="h-52 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>{/if}
      </Panel>
      <Panel title={m.dim_os()} source={src} {asOf} id="dim-os">
        {#if r && os.length}
          <Donut items={os.map((x) => ({ name: x.label, value: x.value }))} otherName={m.dim_other()} label={m.chart_dim_label({ dim: m.dim_os(), count: os.length })} table={dimTable(m.dim_os(), os)} />
        {:else if r}<p class="py-6 text-center text-muted">{m.empty_none()}</p>{:else}<div class="h-52 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>{/if}
      </Panel>
      <Panel title={m.dim_browser()} source={src} {asOf} id="dim-browser">
        {#if r && browser.length}
          <Bars horizontal categories={browser.map((x) => x.label)} series={[{ name: m.series_views(), values: browser.map((x) => x.value) }]} height={Math.max(150, browser.length * 34 + 16)} label={m.chart_dim_label({ dim: m.dim_browser(), count: browser.length })} table={dimTable(m.dim_browser(), browser)} />
        {:else if r}<p class="py-6 text-center text-muted">{m.empty_none()}</p>{:else}<div class="h-52 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>{/if}
      </Panel>
      <Panel title={m.dim_country()} source={src} {asOf} id="dim-country">
        {#if r && country.length}
          <Bars horizontal categories={country.map((x) => x.label)} series={[{ name: m.series_views(), values: country.map((x) => x.value) }]} height={Math.max(150, country.length * 34 + 16)} label={m.chart_dim_label({ dim: m.dim_country(), count: country.length })} table={dimTable(m.dim_country(), country)} />
        {:else if r}<p class="py-6 text-center text-muted">{m.empty_none()}</p>{:else}<div class="h-52 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>{/if}
      </Panel>
    </div>

    <Panel title={m.panel_slow_pages()} source={src} {asOf} id="page-vitals">
      {#if r && r.top_pages.length}
        <Table caption={m.panel_slow_pages()}>
          <thead><tr><th>{m.col_page()}</th>{#if !context.site}<th>{m.col_site()}</th>{/if}<th class="text-right">{m.series_views()}</th><th class="text-right">{m.vital_lcp()}</th></tr></thead>
          <tbody>
            {#each r.top_pages as p (`${p.site_code}${p.path}`)}
              {@const rating = vitalRating('lcp', p.lcp_p75_ms)}
              <tr>
                <td class="font-mono text-xs break-all text-strong">{p.path}</td>
                {#if !context.site}<td>{p.site_code}</td>{/if}
                <td class="text-right tabular-nums">{p.views.toLocaleString()}</td>
                <td class="text-right whitespace-nowrap tabular-nums">{fmtMs(p.lcp_p75_ms)} {#if rating}<Badge tone={tone[rating]} class="ml-1">{t(`rating_${rating}`)}</Badge>{/if}</td>
              </tr>
            {/each}
          </tbody>
        </Table>
      {:else if r}
        <p class="py-6 text-center text-muted">{m.empty_none()}</p>
      {:else}
        <div class="h-32 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
      {/if}
    </Panel>
  </div>
{/if}
