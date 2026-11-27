<script lang="ts">
  import type { Snippet } from 'svelte';
  /** A label, a control, help text and an error line, wired together for screen readers. The control gets `id`. */
  let { label, id, help, error, children }: { label: string; id: string; help?: string; error?: string | null; children: Snippet } = $props();
</script>

<div class="flex flex-col gap-1">
  <label for={id} class="text-sm font-medium text-strong">{label}</label>
  {@render children()}
  {#if help}<p id="{id}-help" class="text-xs text-muted">{help}</p>{/if}
  {#if error}<p id="{id}-err" role="alert" class="text-xs text-danger-text">{error}</p>{/if}
</div>
