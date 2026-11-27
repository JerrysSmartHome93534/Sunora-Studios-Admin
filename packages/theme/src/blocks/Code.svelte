<script lang="ts">
  // Code block: shown as text, never executed.
  let { code, language = '' }: { code: string; language?: string } = $props();
</script>

<pre class="t-code" data-language={language || undefined}><code>{code}</code></pre>
