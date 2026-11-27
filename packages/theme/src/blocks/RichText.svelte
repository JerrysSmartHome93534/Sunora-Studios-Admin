<script lang="ts">
  // Rich text block. Sanitized again on render (CONTENT_MODEL.md section 3), whatever the source.
  import { sanitizeHtml } from '@tpl/core/sanitize';
  let { html }: { html: string } = $props();
</script>

<div class="t-prose">{@html sanitizeHtml(html)}</div>
