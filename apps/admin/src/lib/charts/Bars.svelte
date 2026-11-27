<script lang="ts">
  import Chart, { type ChartTable } from './Chart.svelte';
  import { barsOption, type BarSeries, type ColorRole } from './options.ts';
  let { categories, series, label, table, stacked = false, horizontal = false, unit = '', colors, height = 240 }: { categories: string[]; series: BarSeries[]; label: string; table: ChartTable; stacked?: boolean; horizontal?: boolean; unit?: string; colors?: (ColorRole | undefined)[]; height?: number } = $props();
</script>

<Chart option={(p) => barsOption({ categories, series, p, stacked, horizontal, unit, colors })} {label} {table} {height} />
