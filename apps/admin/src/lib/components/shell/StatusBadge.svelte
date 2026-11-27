<script lang="ts">
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import Badge from '../ui/Badge.svelte';
  /** ok / failing with an icon and a word: never colour alone. */
  let { ok, okText, badText }: { ok: boolean; okText: string; badText: string } = $props();
</script>

<Badge tone={ok ? 'ok' : 'danger'} class="gap-1">
  {#if ok}<CircleCheck class="size-3.5" aria-hidden="true" />{:else}<CircleX class="size-3.5" aria-hidden="true" />{/if}
  {ok ? okText : badText}
</Badge>
