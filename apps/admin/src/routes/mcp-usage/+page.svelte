<script lang="ts">
  import { onMount } from 'svelte';
  import Bars from '#lib/charts/Bars.svelte';
  import { fmtMs } from '#lib/charts/format.ts';
  import Kpi from '#lib/components/shell/Kpi.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Panel from '#lib/components/shell/Panel.svelte';
  import RangeTabs from '#lib/components/shell/RangeTabs.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api } from '#lib/api.ts';
  import type { McpUsage } from '#lib/dashboard-types.ts';
  import { m, t } from '#lib/i18n.ts';
  import { Resource } from '#lib/stores/resource.svelte.ts';

  const report = new Resource<McpUsage>(() => api.get('/api/mcp-usage'));
  onMount(() => void report.load());
  let range = $state('30');
  const r = $derived(report.data);
  const k = $derived(range === '7' ? ('last_7d' as const) : ('last_30d' as const));
  const totals = $derived(r?.totals[k]);
  const tools = $derived((r?.tools ?? []).map((x) => ({ tool: x.tool, ...x[k] })).filter((x) => x.calls > 0).sort((a, b) => b.calls - a.calls));
  const src = $derived(m.src_mcp());
  const asOf = $derived(report.loadedAt);
</script>

<PageHead title={t('sec_mcp_usage')} lede={t('help_mcp_usage')}>
  {#snippet actions()}
    <RangeTabs bind:value={range} label={m.range_label()} options={[{ value: '7', label: m.range_days({ days: 7 }) }, { value: '30', label: m.range_days({ days: 30 }) }]} />
  {/snippet}
</PageHead>

{#if report.error && !r}
  <LoadError detail={report.error} onretry={() => report.load()} />
{:else}
  <div class="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-4" data-testid="kpi-grid">
    <Kpi label={m.kpi_mcp_calls()} value={totals?.calls.toLocaleString()} source={src} {asOf} state={r ? 'ok' : 'loading'} />
    <Kpi label={m.kpi_mcp_errors()} value={totals?.errors.toLocaleString()} tone={totals?.errors ? 'warn' : 'ok'} source={src} {asOf} state={r ? 'ok' : 'loading'} />
    <Kpi label={m.kpi_p50()} value={fmtMs(totals?.p50_ms)} source={src} {asOf} state={r ? 'ok' : 'loading'} />
    <Kpi label={m.kpi_p95()} value={fmtMs(totals?.p95_ms)} source={src} {asOf} state={r ? 'ok' : 'loading'} />
  </div>

  {#if r?.truncated}<p role="note" class="mt-4 rounded-card bg-warn-soft px-3 py-2 text-sm text-warn">{m.mcp_truncated()}</p>{/if}

  <div class="mt-6 flex flex-col gap-4">
    <Panel title={m.panel_mcp_calls()} source={src} {asOf} id="mcp-calls">
      {#if r && tools.length}
        <Bars
          stacked
          categories={tools.map((x) => x.tool)}
          series={[
            { name: m.series_ok(), values: tools.map((x) => x.calls - x.errors) },
            { name: m.series_errors(), values: tools.map((x) => x.errors) },
          ]}
          colors={[undefined, 'danger']}
          height={260}
          label={m.chart_mcp_label({ count: tools.length, calls: totals?.calls ?? 0, errors: totals?.errors ?? 0 })}
          table={{ caption: m.panel_mcp_calls(), columns: [m.col_tool(), m.series_ok(), m.series_errors()], rows: tools.map((x) => [x.tool, x.calls - x.errors, x.errors]) }}
        />
      {:else if r}<p class="py-6 text-center text-muted">{m.empty_mcp()}</p>{:else}<div class="h-52 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>{/if}
    </Panel>

    <Panel title={m.panel_mcp_tools()} source={src} {asOf} id="mcp-tools">
      {#if r && tools.length}
        <Table caption={m.panel_mcp_tools()}>
          <thead><tr><th>{m.col_tool()}</th><th class="text-right">{m.kpi_mcp_calls()}</th><th class="text-right">{m.kpi_mcp_errors()}</th><th class="text-right">{m.kpi_p50()}</th><th class="text-right">{m.kpi_p95()}</th></tr></thead>
          <tbody>
            {#each tools as x (x.tool)}
              <tr><td class="font-mono text-xs text-strong">{x.tool}</td><td class="text-right tabular-nums">{x.calls}</td><td class="text-right tabular-nums">{x.errors}</td><td class="text-right tabular-nums">{fmtMs(x.p50_ms)}</td><td class="text-right tabular-nums">{fmtMs(x.p95_ms)}</td></tr>
            {/each}
          </tbody>
        </Table>
      {:else if r}<p class="py-6 text-center text-muted">{m.empty_mcp()}</p>{/if}
    </Panel>
  </div>
{/if}
