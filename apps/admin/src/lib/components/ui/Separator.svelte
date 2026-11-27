<script lang="ts">
  import { Separator } from 'bits-ui';
  import { cn } from '#lib/utils.ts';
  let { orientation = 'horizontal', class: cls = '' }: { orientation?: 'horizontal' | 'vertical'; class?: string } = $props();
</script>

<Separator.Root {orientation} class={cn('shrink-0 bg-line', orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px', cls)} />
