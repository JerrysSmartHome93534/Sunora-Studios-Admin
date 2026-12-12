<script lang="ts" module>
  import type { Option } from './options.ts';
  import type { Palette } from './palette.ts';
  export interface ChartTable {
    caption: string;
    columns: string[];
    /** null = no data that day, shown as a dash. */
    rows: (string | number | null)[][];
  }
  export type OptionFn = (p: Palette) => Option;
</script>

<script lang="ts">
  // The one ECharts wrapper. ECharts itself is loaded on first mount (dynamic import), so it is not in the first-load bundle.
  //  - Colours: read from the brand tokens at mount and again whenever light/dark changes.
  //  - Size: follows its box (ResizeObserver).
  //  - Access: the canvas gets an aria-label summary; the same numbers sit in a visually hidden table right after it.
  import { onMount } from 'svelte';
  import { m } from '#lib/i18n.ts';
  import { theme } from '#lib/stores/theme.svelte.ts';
  import { cn } from '#lib/utils.ts';
  import type { EChartsInstance } from './echarts-lite.ts';
  import { readPalette } from './palette.ts';

  let { option, label, table, height = 220, class: cls = '' }: { option: OptionFn; label: string; table: ChartTable; height?: number; class?: string } = $props();

  let host: HTMLDivElement;
  let chart: EChartsInstance | null = null;
  let ready = $state(false);
  let failed = $state(false);

  const reducedMotion = (): boolean => {
    try {
      return matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  };

  onMount(() => {
    let alive = true;
    let ro: ResizeObserver | undefined;
    import('./echarts-lite.ts')
      .then(({ echarts }) => {
        if (!alive) return;
        chart = echarts.init(host, undefined, { renderer: 'canvas' });
        try {
          ro = new ResizeObserver(() => chart?.resize());
          ro.observe(host);
        } catch {
          /* no ResizeObserver: the chart keeps its first size */
        }
        ready = true;
      })
      .catch(() => {
        failed = true;
      });
    return () => {
      alive = false;
      ro?.disconnect();
      chart?.dispose();
      chart = null;
    };
  });

  // Draw (and redraw on new data or a look change). `theme.revision` bumps on light/dark, accent and contrast changes.
  $effect(() => {
    void theme.revision;
    if (!ready || !chart) return;
    chart.setOption({ ...option(readPalette()), animation: !reducedMotion() }, true);
  });
</script>

<figure class={cn('relative m-0 w-full', cls)} data-chart data-ready={ready ? '1' : '0'}>
  <div bind:this={host} role="img" aria-label={label} class="w-full" style:height="{height}px"></div>
  {#if !ready && !failed}
    <div class="absolute inset-0 animate-pulse rounded-card bg-surface-muted" aria-hidden="true"></div>
  {/if}
  {#if failed}<p class="absolute inset-0 grid place-items-center text-sm text-muted">{m.chart_failed()}</p>{/if}
  <!-- A table ignores width:1px, so the sr-only clip sits on a wrapper. -->
  <div class={failed ? 'mt-2' : 'sr-only'}><table class="w-full text-left text-sm">
    <caption>{table.caption}</caption>
    <thead><tr>{#each table.columns as c (c)}<th scope="col">{c}</th>{/each}</tr></thead>
    <tbody>
      {#each table.rows as r, i (i)}<tr>{#each r as cell, j (j)}<td>{cell ?? '—'}</td>{/each}</tr>{/each}
    </tbody>
  </table></div>
</figure>
