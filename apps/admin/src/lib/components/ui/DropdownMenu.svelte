<script lang="ts">
  import { DropdownMenu } from 'bits-ui';
  import type { Snippet } from 'svelte';

  export interface MenuItem {
    label: string;
    onselect?: () => void;
    href?: string;
    /** Marks the current choice (radio-like menus). */
    checked?: boolean;
    disabled?: boolean;
  }
  let { items, label, trigger }: { items: MenuItem[]; label: string; trigger: Snippet<[Record<string, unknown>]> } = $props();
  const itemClass = 'flex cursor-pointer items-center gap-2 rounded-card px-3 py-2 text-sm text-fg outline-none data-[disabled]:opacity-[var(--disabled-opacity)] data-[highlighted]:bg-surface-muted data-[highlighted]:text-strong';
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      {@render trigger({ ...props, 'aria-label': label })}
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Portal>
    <DropdownMenu.Content align="end" sideOffset={6} class="z-[150] min-w-48 rounded-card border border-line bg-surface p-1 shadow-[var(--shadow-lift)]">
      {#each items as item (item.label)}
        {#if item.href}
          <DropdownMenu.Item disabled={item.disabled} class={itemClass}>
            {#snippet child({ props })}
              <a {...props} href={item.href}>{item.label}</a>
            {/snippet}
          </DropdownMenu.Item>
        {:else}
          <DropdownMenu.Item disabled={item.disabled} onSelect={item.onselect} class={itemClass}>
            <span class="w-4" aria-hidden="true">{item.checked ? '✓' : ''}</span>
            {item.label}
          </DropdownMenu.Item>
        {/if}
      {/each}
    </DropdownMenu.Content>
  </DropdownMenu.Portal>
</DropdownMenu.Root>
