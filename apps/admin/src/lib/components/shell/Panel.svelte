<script lang="ts">
  import type { Snippet } from 'svelte';
  import { fmtAsOf } from '#lib/charts/format.ts';
  import { getLocale, m } from '#lib/i18n.ts';
  import { cn } from '#lib/utils.ts';
  import Card from '../ui/Card.svelte';

  /** A titled card for one chart or list. Always shows where its numbers come from and when they were true. */
  let { title, source, asOf, class: cls = '', actions, children, id }: { title: string; source?: string; asOf?: string | null; class?: string; actions?: Snippet; children: Snippet; id?: string } = $props();
  const uid = $props.id();
  const at = (iso: string): string => fmtAsOf(iso, getLocale());
</script>

<Card class={cn('flex flex-col gap-3', cls)} role="group" aria-labelledby="{uid}-t" data-panel={id}>
  <div class="flex flex-wrap items-center justify-between gap-2">
    <h2 id="{uid}-t" class="text-base font-semibold text-strong">{title}</h2>
    {#if actions}<div class="flex flex-wrap gap-2">{@render actions()}</div>{/if}
  </div>
  {@render children()}
  {#if source || asOf}
    <p class="text-xs text-muted">{[source ? m.kpi_source({ source }) : '', asOf ? m.kpi_as_of({ time: at(asOf) }) : ''].filter(Boolean).join(' · ')}</p>
  {/if}
</Card>
