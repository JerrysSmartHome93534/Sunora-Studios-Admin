<script lang="ts">
  import Chart, { type ChartTable } from './Chart.svelte';
  import { lineOption, type LineSeries } from './options.ts';
  /** A line chart. Mark a series `previous` for the dashed previous-period comparison drawn under the current one. */
  let { x, series, label, table, height = 240, fmtX, fmtTip }: { x: string[]; series: LineSeries[]; label: string; table: ChartTable; height?: number; fmtX?: (s: string) => string; fmtTip?: (s: string, i: number) => string } = $props();
</script>

<Chart option={(p) => lineOption({ x, series, p, fmtX, fmtTip })} {label} {table} {height} />
