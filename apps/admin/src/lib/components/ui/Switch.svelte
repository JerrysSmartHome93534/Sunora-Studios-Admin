<script lang="ts">
  import { Switch } from 'bits-ui';
  import { cn } from '#lib/utils.ts';
  let { checked = $bindable(false), label, class: cls = '' }: { checked?: boolean; label: string; class?: string } = $props();
</script>

<Switch.Root bind:checked aria-label={label} class={cn('inline-flex h-6 w-11 shrink-0 items-center rounded-pill border border-line bg-surface-muted p-0.5 transition-colors data-[state=checked]:bg-accent', cls)}>
  <Switch.Thumb class="block size-5 rounded-full bg-strong transition-transform data-[state=checked]:translate-x-5 data-[state=checked]:bg-on-accent" />
</Switch.Root>
