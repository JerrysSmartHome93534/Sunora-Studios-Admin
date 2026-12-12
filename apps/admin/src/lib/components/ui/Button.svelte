<script lang="ts">
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.ts';

  type Variant = 'default' | 'outline' | 'ghost' | 'danger';
  type Size = 'md' | 'sm' | 'icon';
  let { variant = 'default', size = 'md', type = 'button', class: cls = '', children, ...rest }: HTMLButtonAttributes & { variant?: Variant; size?: Size } = $props();

  const variants: Record<Variant, string> = {
    default: 'bg-accent text-on-accent hover:opacity-90',
    outline: 'border border-line bg-surface text-strong hover:bg-surface-muted',
    ghost: 'text-fg hover:bg-surface-muted',
    danger: 'bg-danger text-on-danger hover:opacity-90',
  };
  const sizes: Record<Size, string> = { md: 'h-9 px-4 text-sm', sm: 'h-8 px-3 text-sm', icon: 'size-9' };
</script>

<button {type} class={cn('inline-flex shrink-0 items-center justify-center gap-2 rounded-card font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-[var(--disabled-opacity)]', variants[variant], sizes[size], cls)} {...rest}>
  {@render children?.()}
</button>
