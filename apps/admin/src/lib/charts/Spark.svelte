<script lang="ts">
  import Chart, { type ChartTable } from './Chart.svelte';
  import { sparkOption } from './options.ts';
  let { values, label, table, height = 48, color }: { values: number[]; label: string; table: ChartTable; height?: number; color?: string } = $props();
</script>

<Chart option={(p) => sparkOption(values, p, color)} {label} {table} {height} />
