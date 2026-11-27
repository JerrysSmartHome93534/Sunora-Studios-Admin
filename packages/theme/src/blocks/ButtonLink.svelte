<script lang="ts">
  // Button block: a link styled as a button. An unsafe or empty URL renders as plain text.
  import { safeUrl } from '@tpl/core/sanitize';
  let { label, url, style = 'primary' }: { label: string; url: string; style?: 'primary' | 'secondary' } = $props();
  const href = $derived(safeUrl(url));
</script>

<p class="t-button-row">
  {#if href}<a class="t-button" data-style={style} {href}>{label}</a>{:else}<span class="t-button" data-style={style}>{label}</span>{/if}
</p>
