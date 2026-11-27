<script lang="ts">
  import Chart, { type ChartTable } from './Chart.svelte';
  import { donutOption } from './options.ts';
  let { items, label, table, otherName, height = 240 }: { items: { name: string; value: number }[]; label: string; table: ChartTable; otherName?: string; height?: number } = $props();
</script>

<Chart option={(p) => donutOption({ items, p, otherName })} {label} {table} {height} />
