<script lang="ts">
  import type { Snippet } from 'svelte';
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Minus from '@lucide/svelte/icons/minus';
  import { fmtAsOf, type Trend } from '#lib/charts/format.ts';
  import { getLocale, m } from '#lib/i18n.ts';
  import { cn } from '#lib/utils.ts';
  import Card from '../ui/Card.svelte';
  import Skeleton from '../ui/Skeleton.svelte';

  /**
   * One number with its label, change vs the previous period, and where it came from (KPIS.md: every number states its
   * source and "as of"). States: ok, loading (skeleton), not_configured, paused (shows the last good time).
   */
  let {
    label,
    value,
    unit,
    hint,
    source,
    asOf,
    tone = 'neutral',
    trend,
    trendLabel,
    state = 'ok',
    pausedAt,
    children,
  }: {
    label: string;
    value?: string | number;
    unit?: string;
    hint?: string;
    /** Where the number comes from, e.g. "Cloudflare Web Analytics". */
    source?: string;
    /** ISO time the number was true at; shown as "As of ...". */
    asOf?: string | null;
    tone?: 'neutral' | 'warn' | 'danger' | 'ok';
    trend?: Trend | null;
    /** What the change is measured against, e.g. "vs previous 30 days". */
    trendLabel?: string;
    state?: 'ok' | 'loading' | 'not_configured' | 'paused';
    /** ISO time of the last good reading, for `paused`. */
    pausedAt?: string | null;
    /** Optional sparkline under the number. */
    children?: Snippet;
  } = $props();

  const at = (iso: string): string => fmtAsOf(iso, getLocale());
  const trendText = $derived.by(() => {
    if (!trend) return '';
    const sign = trend.abs > 0 ? '+' : trend.abs < 0 ? '−' : '';
    return trend.pct === null ? `${sign}${Math.abs(trend.abs).toLocaleString()}` : `${sign}${Math.abs(trend.pct).toLocaleString(undefined, { maximumFractionDigits: 1 })}%`;
  });
  const trendClass = $derived(trend?.tone === 'good' ? 'text-ok' : trend?.tone === 'bad' ? 'text-danger' : 'text-muted');
  const trendWord = $derived(trend ? (trend.dir === 'up' ? m.trend_up() : trend.dir === 'down' ? m.trend_down() : m.trend_flat()) : '');
  const verdict = $derived(trend?.tone === 'good' ? m.trend_good() : trend?.tone === 'bad' ? m.trend_bad() : '');
</script>

<Card class="flex flex-col gap-1" data-kpi data-state={state}>
  <p class="text-sm text-muted">{label}</p>
  {#if state === 'loading'}
    <div role="status" aria-label={m.loading()} class="flex flex-col gap-2 pt-1">
      <Skeleton class="h-9 w-24" />
      <Skeleton class="h-3 w-32" />
    </div>
  {:else if state === 'not_configured'}
    <p class="text-lg leading-tight font-semibold text-muted" data-testid="kpi-not-configured">{m.kpi_not_configured()}</p>
    {#if hint}<p class="text-sm text-fg">{hint}</p>{/if}
  {:else}
    {#if state === 'paused'}
      <p class="w-fit rounded-pill bg-warn-soft px-2 py-0.5 text-xs font-semibold text-warn" data-testid="kpi-paused">{pausedAt ? m.kpi_paused({ time: at(pausedAt) }) : m.kpi_paused_unknown()}</p>
    {/if}
    <p class={cn('flex items-baseline gap-1 leading-none font-bold', String(value ?? '').length > 8 ? 'text-2xl' : 'text-[length:var(--fs-stat)]', tone === 'danger' ? 'text-danger' : tone === 'warn' ? 'text-warn' : tone === 'ok' ? 'text-ok' : 'text-strong')}>
      <span>{value ?? '—'}</span>
      {#if unit}<span class="text-base font-semibold text-muted">{unit}</span>{/if}
    </p>
    {#if trend}
      <p class={cn('flex items-center gap-1 text-sm font-semibold', trendClass)} data-testid="kpi-trend" data-dir={trend.dir} data-tone={trend.tone}>
        {#if trend.dir === 'up'}<ArrowUp class="size-4" aria-hidden="true" />{:else if trend.dir === 'down'}<ArrowDown class="size-4" aria-hidden="true" />{:else}<Minus class="size-4" aria-hidden="true" />{/if}
        <span>{trendText}</span>
        <span class="sr-only">{trendWord}{verdict ? `, ${verdict}` : ''}</span>
        {#if trendLabel}<span class="font-normal text-muted">{trendLabel}</span>{/if}
      </p>
    {/if}
    {#if hint}<p class="text-sm text-fg">{hint}</p>{/if}
    {@render children?.()}
  {/if}
  {#if source || asOf}
    <p class="mt-1 text-xs text-muted">{[source ? m.kpi_source({ source }) : '', asOf ? m.kpi_as_of({ time: at(asOf) }) : ''].filter(Boolean).join(' · ')}</p>
  {/if}
</Card>
