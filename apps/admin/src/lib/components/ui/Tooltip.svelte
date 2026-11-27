<script lang="ts">
  import { Tooltip } from 'bits-ui';
  import type { Snippet } from 'svelte';

  /** Wrap any control: `{#snippet trigger(props)}<Button {...props}>…{/snippet}`. The text also stays on the control as its aria-label. */
  let { text, trigger }: { text: string; trigger: Snippet<[Record<string, unknown>]> } = $props();
</script>

<Tooltip.Provider delayDuration={300}>
  <Tooltip.Root>
    <Tooltip.Trigger>
      {#snippet child({ props })}
        {@render trigger({ ...props, 'aria-label': text })}
      {/snippet}
    </Tooltip.Trigger>
    <Tooltip.Portal>
      <Tooltip.Content sideOffset={6} class="z-[300] rounded-card bg-strong px-2 py-1 text-xs text-page shadow-[var(--shadow-lift)]">{text}</Tooltip.Content>
    </Tooltip.Portal>
  </Tooltip.Root>
</Tooltip.Provider>
