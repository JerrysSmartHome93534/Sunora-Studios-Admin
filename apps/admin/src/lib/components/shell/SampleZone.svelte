<script lang="ts">
  import type { Snippet } from 'svelte';
  import { m } from '#lib/i18n.ts';
  // Everything inside is made up and says so (KPIS.md: a section without real data shows this banner).
  let { children }: { children?: Snippet } = $props();
</script>

<section class="sample-zone p-3" aria-label={m.sample_banner()}>
  <p role="note" class="mb-3 flex flex-wrap items-baseline gap-x-3 rounded-card bg-warn-soft px-3 py-2 text-sm text-warn">
    <strong>{m.sample_banner()}</strong>
    <span>{m.sample_detail()}</span>
  </p>
  {@render children?.()}
</section>
