<script lang="ts">
  import { cn } from '#lib/utils.ts';
  let { class: cls = '' }: { class?: string } = $props();
</script>

<div class={cn('animate-pulse rounded-card bg-surface-muted', cls)} aria-hidden="true"></div>
