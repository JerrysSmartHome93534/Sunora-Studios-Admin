<script lang="ts">
  // Heading block: h2-h4 (the page title is the only h1). Out-of-range levels are clamped.
  let { level = 2, text }: { level?: number; text: string } = $props();
  const tag = $derived(`h${Math.min(4, Math.max(2, Math.round(level || 2)))}`);
</script>

<svelte:element this={tag} class="t-heading">{text}</svelte:element>
