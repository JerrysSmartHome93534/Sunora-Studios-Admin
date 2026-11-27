<script lang="ts">
  import type { Snippet } from 'svelte';
  import { m } from '#lib/i18n.ts';
  /** A short "how this works" fold-out at the top of a screen. */
  let { children, id }: { children: Snippet; id: string } = $props();
</script>

<details class="mb-4 rounded-card border border-line bg-surface px-4 py-2 text-sm text-fg" data-testid="help-{id}">
  <summary class="cursor-pointer font-medium text-strong">{m.sx_help_summary()}</summary>
  <div class="mt-2 flex max-w-prose flex-col gap-2 text-muted">{@render children()}</div>
</details>
