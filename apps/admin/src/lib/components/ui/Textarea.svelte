<script lang="ts">
  import type { HTMLTextareaAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.ts';
  let { value = $bindable(''), class: cls = '', ...rest }: HTMLTextareaAttributes = $props();
</script>

<textarea bind:value class={cn('min-h-20 w-full rounded-card border border-line bg-surface px-3 py-2 text-sm text-strong placeholder:text-muted disabled:opacity-[var(--disabled-opacity)]', cls)} {...rest}></textarea>
