<script lang="ts">
  // Quote block: the words, then who said it and where.
  let { text, source = '', outlet = '' }: { text: string; source?: string; outlet?: string } = $props();
</script>

<figure class="t-quote">
  <blockquote><p>{text}</p></blockquote>
  {#if source || outlet}<figcaption>{[source, outlet].filter(Boolean).join(', ')}</figcaption>{/if}
</figure>
