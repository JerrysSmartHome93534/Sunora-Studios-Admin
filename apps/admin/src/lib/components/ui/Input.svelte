<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.ts';
  let { value = $bindable(''), class: cls = '', ...rest }: HTMLInputAttributes = $props();
</script>

<input bind:value class={cn('h-9 w-full rounded-card border border-line bg-surface px-3 text-sm text-strong placeholder:text-muted disabled:opacity-[var(--disabled-opacity)]', cls)} {...rest} />
