<script lang="ts">
  import { Tabs } from 'bits-ui';
  import type { Snippet } from 'svelte';

  interface Tab {
    value: string;
    label: string;
  }
  let { tabs, value = $bindable(), label, panel }: { tabs: Tab[]; value?: string; label: string; panel: Snippet<[string]> } = $props();
  $effect.pre(() => {
    value ??= tabs[0]?.value;
  });
</script>

<Tabs.Root bind:value>
  <Tabs.List aria-label={label} class="flex gap-1 border-b border-line">
    {#each tabs as tab (tab.value)}
      <Tabs.Trigger value={tab.value} class="-mb-px border-b-2 border-transparent px-3 py-2 text-sm font-medium text-muted hover:text-strong data-[state=active]:border-ring data-[state=active]:text-strong">{tab.label}</Tabs.Trigger>
    {/each}
  </Tabs.List>
  {#each tabs as tab (tab.value)}
    <Tabs.Content value={tab.value} class="pt-4">{@render panel(tab.value)}</Tabs.Content>
  {/each}
</Tabs.Root>
