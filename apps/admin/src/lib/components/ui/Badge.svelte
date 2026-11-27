<script lang="ts">
  import type { HTMLAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.ts';

  type Tone = 'neutral' | 'ok' | 'warn' | 'danger';
  let { tone = 'neutral', class: cls = '', children, ...rest }: HTMLAttributes<HTMLSpanElement> & { tone?: Tone } = $props();
  const tones: Record<Tone, string> = {
    neutral: 'bg-surface-muted text-fg',
    ok: 'bg-ok-soft text-ok',
    warn: 'bg-warn-soft text-warn',
    danger: 'bg-danger-soft text-danger-text',
  };
</script>

<span class={cn('inline-flex items-center rounded-pill px-2 py-0.5 text-xs font-semibold', tones[tone], cls)} {...rest}>{@render children?.()}</span>
