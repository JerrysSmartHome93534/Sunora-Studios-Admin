<script lang="ts">
  import { m } from '#lib/i18n.ts';
  import Button from '../ui/Button.svelte';
  let { detail, onretry }: { detail: string; onretry: () => void } = $props();
</script>

<div role="alert" class="flex flex-wrap items-center gap-3 rounded-card border border-danger bg-danger-soft px-4 py-3 text-danger-text">
  <p class="flex-1">{m.load_error({ detail })}</p>
  <Button variant="outline" size="sm" onclick={onretry}>{m.retry()}</Button>
</div>
