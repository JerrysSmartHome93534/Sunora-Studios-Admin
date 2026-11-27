<script lang="ts">
  import { onMount } from 'svelte';
  import { compact, isStale } from '#lib/charts/format.ts';
  import Kpi from '#lib/components/shell/Kpi.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import Meter from '#lib/components/shell/Meter.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Panel from '#lib/components/shell/Panel.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import { api } from '#lib/api.ts';
  import type { BudgetResponse } from '#lib/dashboard-types.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { Resource } from '#lib/stores/resource.svelte.ts';

  const locale = getLocale();
  const report = new Resource<BudgetResponse, boolean>((refresh) => api.get('/api/budget', { refresh: refresh ? 1 : undefined }));
  onMount(() => void report.load(false));
  const r = $derived(report.data);
  const src = $derived(m.src_cloudflare());
  const asOf = $derived(r?.cached_at ?? report.loadedAt);
  const warnAt = $derived(r?.warn_at_fraction ?? 0.7);
  const paused = $derived(!!r?.configured && (!!r.error || isStale(r.cached_at ?? null, new Date(), 24)));
</script>

<PageHead title={t('sec_budget')} lede={t('help_budget')}>
  {#snippet actions()}<Button variant="outline" size="sm" onclick={() => report.load(true)} disabled={report.loading}>{m.refresh()}</Button>{/snippet}
</PageHead>

{#if report.error && !r}
  <LoadError detail={report.error} onretry={() => report.load(false)} />
{:else}
  <div class="flex flex-col gap-4">
    <Panel title={m.panel_allowances()} source={src} {asOf} id="allowances">
      {#if !r}
        <div class="h-40 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
      {:else if !r.configured}
        <p class="py-6 text-center text-muted" data-testid="budget-not-configured">{m.budget_not_configured()}</p>
      {:else}
        {#if paused}
          <p role="note" class="rounded-card bg-warn-soft px-3 py-2 text-sm text-warn" data-testid="budget-paused">{r.cached_at ? m.kpi_paused({ time: new Date(r.cached_at).toLocaleString(locale) }) : m.budget_paused()}</p>
        {/if}
        <p class="text-sm text-muted">{m.budget_period({ from: r.period?.from ?? '', to: r.period?.to ?? '', pct: Math.round(warnAt * 100) })}</p>
        {#if r.items.length}
          <div class="grid grid-cols-1 gap-5 md:grid-cols-2" data-testid="allowance-meters">
            {#each r.items as i (i.code)}
              <Meter label={i.label} used={i.used} allowance={i.allowance} usedText={compact(i.used)} allowanceText={compact(i.allowance)} {warnAt} />
            {/each}
          </div>
        {/if}
      {/if}
    </Panel>

    <div class="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Panel title={m.panel_d1_today()} source={m.src_meta()} asOf={report.loadedAt} id="d1-today">
        {#if r}
          <Meter label={m.d1_writes_today()} used={r.d1_writes_today.used} allowance={r.d1_writes_today.limit} usedText={r.d1_writes_today.used.toLocaleString()} allowanceText={r.d1_writes_today.limit.toLocaleString()} {warnAt} />
        {:else}<div class="h-16 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>{/if}
      </Panel>
      <Kpi label={m.kpi_purge_pending()} value={r?.purge.pending} source={m.src_purge()} asOf={report.loadedAt} state={r ? 'ok' : 'loading'} />
      <Kpi label={m.kpi_failed_purges()} value={r?.purge.failed} tone={r?.purge.failed ? 'danger' : 'ok'} source={m.src_purge()} asOf={report.loadedAt} state={r ? 'ok' : 'loading'} />
    </div>
  </div>
{/if}
