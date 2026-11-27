<script lang="ts">
  import type { Component, Snippet } from 'svelte';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let { icon: Icon, title, hint, children }: { icon?: Component<any>; title: string; hint?: string; children?: Snippet } = $props();
</script>

<div class="flex flex-col items-center gap-2 rounded-card border border-dashed border-line bg-surface px-6 py-12 text-center">
  {#if Icon}<Icon class="size-8 text-muted" aria-hidden="true" />{/if}
  <h2 class="text-lg font-semibold text-strong">{title}</h2>
  {#if hint}<p class="max-w-md text-muted">{hint}</p>{/if}
  {@render children?.()}
</div>
