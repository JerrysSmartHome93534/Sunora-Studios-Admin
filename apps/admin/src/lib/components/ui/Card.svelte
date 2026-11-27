<script lang="ts">
  import type { HTMLAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.ts';

  let { class: cls = '', children, ...rest }: HTMLAttributes<HTMLDivElement> = $props();
</script>

<div class={cn('rounded-card border border-line bg-surface p-4 text-fg', cls)} {...rest}>{@render children?.()}</div>
