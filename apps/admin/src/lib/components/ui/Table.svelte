<script lang="ts">
  import type { Snippet } from 'svelte';
  import { cn } from '#lib/utils.ts';
  /** A scrolling wrapper plus table styling. Put <thead>/<tbody> in; th/td get padding and row lines from here. */
  let { caption, class: cls = '', children }: { caption: string; class?: string; children: Snippet } = $props();
</script>

<div class="relative overflow-x-auto rounded-card border border-line">
  <table class={cn('w-full border-collapse text-left text-sm [&_td]:border-t [&_td]:border-line [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2 [&_th]:font-semibold [&_th]:text-strong', cls)}>
    <caption class="sr-only">{caption}</caption>
    {@render children()}
  </table>
</div>
