<script lang="ts">
  import Chart, { type ChartTable } from './Chart.svelte';
  import { heatmapOption } from './options.ts';
  /** Day (rows) by hour (columns). `cells` are [hourIndex, dayIndex, value]. */
  let { xLabels, yLabels, cells, label, table, unit = '', height = 280 }: { xLabels: string[]; yLabels: string[]; cells: [number, number, number][]; label: string; table: ChartTable; unit?: string; height?: number } = $props();
  const max = $derived(cells.reduce((a, c) => Math.max(a, c[2]), 0));
</script>

<Chart option={(p) => heatmapOption({ xLabels, yLabels, cells, max, p, unit })} {label} {table} {height} />
