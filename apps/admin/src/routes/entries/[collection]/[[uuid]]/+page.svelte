<script lang="ts">
  import { page } from '$app/state';
  import EntriesSection from '#lib/editor/EntriesSection.svelte';
</script>

<EntriesSection code={page.params.collection ?? ''} uuid={page.params.uuid ?? null} />
