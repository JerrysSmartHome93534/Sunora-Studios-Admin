<script lang="ts">
  import { onMount } from 'svelte';
  import Bars from '#lib/charts/Bars.svelte';
  import { alignPrevious, compact, dataAsOf, fillDays, fmtMs, longDay, shortDay, sourceState, trend, vitalRating, type VitalMetric } from '#lib/charts/format.ts';
  import Line from '#lib/charts/Line.svelte';
  import Spark from '#lib/charts/Spark.svelte';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Kpi from '#lib/components/shell/Kpi.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import Meter from '#lib/components/shell/Meter.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Panel from '#lib/components/shell/Panel.svelte';
  import StatusBadge from '#lib/components/shell/StatusBadge.svelte';
  import { api } from '#lib/api.ts';
  import type { AnalyticsReport, BudgetResponse, SitesReport, VisitorsReport } from '#lib/dashboard-types.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { moduleEnabled } from '#lib/sections.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { overview } from '#lib/stores/overview.svelte.ts';
  import { Resource } from '#lib/stores/resource.svelte.ts';
  import { session } from '#lib/stores/session.svelte.ts';

  const locale = getLocale();
  const mods = $derived(session.data?.modules);
  const analyticsOn = $derived(moduleEnabled(mods, 'analytics'));
  const visitsOn = $derived(moduleEnabled(mods, 'visits'));
  const budgetOn = $derived(moduleEnabled(mods, 'budget'));
  const healthOn = $derived(moduleEnabled(mods, 'health'));

  const analytics = new Resource<AnalyticsReport, string>((site) => api.get('/api/analytics', { range: 30, site }));
  const visitors = new Resource<VisitorsReport, string>((site) => api.get('/api/analytics/visitors', { range: 30, site }));
  const sites = new Resource<SitesReport>(() => api.get('/api/sites'));
  const budget = new Resource<BudgetResponse>(() => api.get('/api/budget'));

  $effect(() => {
    const site = context.site;
    if (analyticsOn) void analytics.load(site);
    if (visitsOn) void visitors.load(site);
  });
  onMount(() => {
    void sites.load();
    void budget.load();
  });

  const now = new Date();
  const d = $derived(overview.data);
  const an = $derived(analytics.data);
  const vi = $derived(visitors.data);
  const asOf = $derived(d ? new Date(d.generated_at).toLocaleString(locale) : '');

  const anState = $derived(sourceState({ hasData: !!an, loading: analytics.loading, error: analytics.error, configured: an?.configured ?? false, hasRows: !!an?.data_through, lastGood: an?.refreshed_at ?? null, now }));
  const viState = $derived(sourceState({ hasData: !!vi, loading: visitors.loading, error: visitors.error, configured: vi?.configured ?? false, hasRows: (vi?.views ?? 0) > 0, lastGood: null, now }));
  const anAsOf = $derived(an ? dataAsOf(an.refreshed_at, an.data_through) : null);
  const aligned = $derived(an ? alignPrevious(an.daily, an.prev_daily, (r) => r.visits) : null);
  const viewsTrend = $derived(an ? trend(an.totals.views, an.prev_totals.views, 'up') : null);
  const visitsTrend = $derived(an ? trend(an.totals.visits, an.prev_totals.visits, 'up') : null);
  const anSource = $derived(m.src_analytics());

  const inboxDays = $derived(d ? fillDays(d.inbox_7d.by_day, d.generated_at.slice(0, 10), 7) : []);
  const STAGES = ['idea', 'drafting', 'ready_for_review', 'scheduled', 'posting', 'posted', 'cancelled'];
  const stageLabel = (s: string): string => (s.charAt(0).toUpperCase() + s.slice(1)).replaceAll('_', ' ');
  const stageIx = (s: string): number => (STAGES.includes(s) ? STAGES.indexOf(s) : 99);
  const stages = $derived(d ? Object.entries(d.pipeline).sort((a, b) => stageIx(a[0]) - stageIx(b[0])) : []);

  const attention = $derived.by(() => {
    const a = d?.needs_attention;
    if (!a) return [];
    return [
      { n: a.new_messages, label: m.attn_new_messages({ count: a.new_messages }), href: '/messages' },
      { n: a.drafts_awaiting_review, label: m.attn_drafts({ count: a.drafts_awaiting_review }), href: '/pages' },
      { n: a.health_failures, label: m.attn_health({ count: a.health_failures }), href: '/sites' },
      { n: a.contact_match_pending, label: m.attn_contacts({ count: a.contact_match_pending }), href: '/contacts' },
      { n: a.failed_purge_jobs, label: m.attn_failed_purges({ count: a.failed_purge_jobs }), href: '/budget' },
    ].filter((r) => r.n > 0);
  });

  const vitalTile = (metric: VitalMetric) => {
    const v = vi?.vitals[metric];
    const r = vitalRating(metric, v?.p75);
    return { v: v?.p75 ?? null, r };
  };
  const ratingTone = { good: 'ok', needs_work: 'warn', poor: 'danger' } as const;
  const fmtVital = (metric: VitalMetric, v: number | null): string => (v === null ? '—' : metric === 'cls' ? String(v) : fmtMs(v));
  const items = $derived(budget.data?.items ?? []);
</script>

<PageHead title={t('sec_overview')} lede={d ? m.kpi_as_of({ time: asOf }) : undefined} />

{#if overview.error && !d}
  <LoadError detail={overview.error} onretry={() => overview.load()} />
{/if}

<section aria-labelledby="kpis">
  <h2 id="kpis" class="mb-3 text-lg font-semibold text-strong">{m.overview_kpis()}</h2>
  <div class="grid grid-cols-[repeat(auto-fill,minmax(min(14rem,45%),1fr))] gap-4" data-testid="kpi-grid">
    {#if analyticsOn}
      <Kpi label={m.kpi_views()} value={an ? an.totals.views.toLocaleString() : undefined} trend={viewsTrend} trendLabel={m.vs_prev({ days: 30 })} source={anSource} asOf={anAsOf} state={anState.state} pausedAt={anState.pausedAt} />
      <Kpi label={m.kpi_visits()} value={an ? an.totals.visits.toLocaleString() : undefined} trend={visitsTrend} trendLabel={m.vs_prev({ days: 30 })} source={anSource} asOf={anAsOf} state={anState.state} pausedAt={anState.pausedAt} />
    {/if}
    {#if visitsOn}
      {@const lc = vitalTile('lcp')}
      <Kpi label={m.kpi_lcp()} value={fmtVital('lcp', lc.v)} source={m.src_vitals()} state={viState.state} pausedAt={viState.pausedAt}>
        {#if lc.r}<Badge tone={ratingTone[lc.r]} class="mt-1 w-fit">{t(`rating_${lc.r}`)}</Badge>{/if}
      </Kpi>
    {/if}
    <Kpi label={m.kpi_new_messages()} value={d?.needs_attention.new_messages} tone={d?.needs_attention.new_messages ? 'warn' : 'neutral'} source={m.kpi_source_live()} state={d ? 'ok' : 'loading'} />
    <Kpi label={m.kpi_inbox_7d()} value={d?.inbox_7d.total} source={m.kpi_source_live()} asOf={d?.generated_at} state={d ? 'ok' : 'loading'} />
    <Kpi label={m.kpi_signups_7d()} value={d?.inbox_7d.signups} source={m.kpi_source_live()} asOf={d?.generated_at} state={d ? 'ok' : 'loading'} />
    <Kpi label={m.kpi_sites_healthy()} value={d ? `${d.sites.healthy} / ${d.sites.total}` : undefined} tone={d && d.sites.healthy < d.sites.total ? 'danger' : 'ok'} source={m.src_health()} asOf={d?.generated_at} state={d ? 'ok' : 'loading'} />
    <Kpi label={m.kpi_drafts_review()} value={d?.needs_attention.drafts_awaiting_review} source={m.kpi_source_live()} state={d ? 'ok' : 'loading'} />
    <Kpi label={m.kpi_contacts_pending()} value={d?.needs_attention.contact_match_pending} source={m.kpi_source_live()} state={d ? 'ok' : 'loading'} />
    <Kpi label={m.kpi_failed_purges()} value={d?.needs_attention.failed_purge_jobs} tone={d?.needs_attention.failed_purge_jobs ? 'danger' : 'neutral'} source={m.kpi_source_live()} state={d ? 'ok' : 'loading'} />
    {#if budgetOn}
      <Kpi
        label={m.kpi_budget()}
        value={d ? (d.budget.warn ? m.kpi_budget_warn() : m.kpi_budget_ok()) : undefined}
        tone={d?.budget.warn ? 'warn' : 'ok'}
        source={m.src_cloudflare()}
        asOf={budget.data?.cached_at ?? d?.generated_at}
        state={!d ? 'loading' : !d.budget.configured ? 'not_configured' : d.budget.error ? 'paused' : 'ok'}
        pausedAt={budget.data?.cached_at ?? null}
      />
    {/if}
  </div>
</section>

<div class="mt-8 grid grid-cols-1 gap-4 xl:grid-cols-3">
  {#if analyticsOn}
    <Panel class="xl:col-span-2" title={m.panel_traffic({ days: 30 })} source={anSource} asOf={anAsOf} id="traffic">
      {#if anState.state === 'not_configured'}
        <p class="py-8 text-center text-muted" data-testid="traffic-not-configured">{m.analytics_not_configured()}</p>
      {:else if analytics.error && !an}
        <LoadError detail={analytics.error} onretry={() => analytics.load(context.site)} />
      {:else if aligned && an}
        <Line
          x={aligned.x}
          series={[
            { name: m.series_visits(), values: aligned.current },
            { name: m.series_previous(), values: aligned.previous, previous: true },
          ]}
          fmtX={(s) => shortDay(s, locale)}
          fmtTip={(s) => longDay(s, locale)}
          label={m.chart_traffic_label({ days: 30, total: an.totals.visits, prev: an.prev_totals.visits })}
          table={{ caption: m.panel_traffic({ days: 30 }), columns: [m.col_date(), m.series_visits(), m.series_previous()], rows: aligned.x.map((x, i) => [x, aligned.current[i] ?? null, aligned.previous[i] ?? null]) }}
        />
      {:else}
        <div class="h-60 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
      {/if}
    </Panel>
  {/if}

  <Panel title={m.panel_inbox()} source={m.kpi_source_live()} asOf={d?.generated_at} id="inbox">
    {#if d}
      <p class="text-[length:var(--fs-stat)] leading-none font-bold text-strong">{d.inbox_7d.total}<span class="ml-2 text-base font-semibold text-muted">{m.unit_messages()}</span></p>
      <Spark
        values={inboxDays.map((r) => r.n)}
        label={m.chart_inbox_label({ total: d.inbox_7d.total })}
        table={{ caption: m.panel_inbox(), columns: [m.col_date(), m.unit_messages()], rows: inboxDays.map((r) => [r.date, r.n]) }}
        height={64}
      />
      <p class="text-sm text-muted">{m.inbox_signups({ count: d.inbox_7d.signups })}</p>
    {:else}
      <div class="h-28 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
    {/if}
  </Panel>
</div>

<div class="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
  <Panel title={m.kpi_pipeline()} source={m.src_board()} asOf={d?.generated_at} id="pipeline">
    {#if d && stages.length}
      <Bars
        horizontal
        categories={stages.map(([s]) => stageLabel(s))}
        series={[{ name: m.unit_cards(), values: stages.map(([, n]) => n) }]}
        label={m.chart_pipeline_label({ total: stages.reduce((a, [, n]) => a + n, 0) })}
        table={{ caption: m.kpi_pipeline(), columns: [m.col_stage(), m.unit_cards()], rows: stages.map(([s, n]) => [stageLabel(s), n]) }}
        height={Math.max(140, stages.length * 36 + 16)}
      />
    {:else if d}
      <p class="py-6 text-center text-muted">{m.empty_pipeline()}</p>
    {:else}
      <div class="h-40 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
    {/if}
  </Panel>

  <Panel title={m.panel_attention()} source={m.kpi_source_live()} asOf={d?.generated_at} id="attention">
    {#if d}
      {#if attention.length}
        <ul class="divide-y divide-line text-sm" data-testid="attention-list">
          {#each attention as r (r.href)}
            <li><a class="flex items-center justify-between gap-3 py-2 text-strong hover:underline" href={context.href(r.href)}><span>{r.label}</span><Badge tone="warn">{r.n}</Badge></a></li>
          {/each}
        </ul>
      {:else}
        <p class="py-6 text-center text-muted">{m.attn_none()}</p>
      {/if}
    {:else}
      <div class="h-28 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
    {/if}
  </Panel>

  {#if healthOn}
    <Panel title={m.panel_site_health()} source={m.src_health()} asOf={sites.loadedAt} id="site-health">
      {#if sites.error && !sites.data}
        <LoadError detail={sites.error} onretry={() => sites.load()} />
      {:else if sites.data}
        <ul class="divide-y divide-line text-sm" data-testid="site-health-list">
          {#each sites.data.sites as s (s.site_code)}
            <li class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
              <span class="min-w-0"><strong class="text-strong">{s.site_code}</strong> <span class="text-muted">{s.host ?? ''}</span></span>
              <span class="flex items-center gap-2 text-muted">
                {#if s.health.version}<span>{s.health.version}</span>{/if}
                {#if s.health.ms !== null && !s.synthetic}<span>{fmtMs(s.health.ms)}</span>{/if}
                <StatusBadge ok={s.health.ok} okText={m.health_ok()} badText={s.health.error ? t(`health_${s.health.error}`) : m.health_down()} />
              </span>
            </li>
          {/each}
        </ul>
      {:else}
        <div class="h-28 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
      {/if}
    </Panel>
  {/if}

  {#if budgetOn}
    <Panel title={m.panel_budget_mini()} source={m.src_cloudflare()} asOf={budget.data?.cached_at ?? budget.loadedAt} id="budget-mini">
      {#if budget.data && !budget.data.configured}
        <p class="py-6 text-center text-muted" data-testid="budget-not-configured">{m.budget_not_configured()}</p>
      {:else if budget.data?.error}
        <p class="py-6 text-center text-warn" data-testid="budget-paused">{m.budget_paused()}</p>
      {:else if budget.data}
        <div class="flex flex-col gap-3">
          {#each items as i (i.code)}
            <Meter compact label={i.label} used={i.used} allowance={i.allowance} usedText={compact(i.used)} allowanceText={compact(i.allowance)} warnAt={budget.data.warn_at_fraction} />
          {/each}
        </div>
      {:else if budget.error}
        <LoadError detail={budget.error} onretry={() => budget.load()} />
      {:else}
        <div class="h-28 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
      {/if}
    </Panel>
  {/if}
</div>
