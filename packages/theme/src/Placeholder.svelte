<script lang="ts">
  let { label = 'theme placeholder' }: { label?: string } = $props();
</script>

<span data-theme-placeholder>{label}</span>
