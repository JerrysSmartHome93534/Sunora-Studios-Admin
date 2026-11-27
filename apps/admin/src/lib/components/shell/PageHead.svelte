<script lang="ts">
  import type { Snippet } from 'svelte';
  let { title, lede, actions }: { title: string; lede?: string; actions?: Snippet } = $props();
</script>

<header class="mb-6 flex flex-wrap items-end justify-between gap-3">
  <div class="min-w-0">
    <h1 class="text-[length:var(--fs-page-title)] leading-tight font-bold text-strong">{title}</h1>
    {#if lede}<p class="mt-1 max-w-prose text-muted">{lede}</p>{/if}
  </div>
  {#if actions}<div class="flex flex-wrap gap-2">{@render actions()}</div>{/if}
</header>
