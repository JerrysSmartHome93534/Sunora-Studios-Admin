<script lang="ts">
  import { m } from '#lib/i18n.ts';
  import { scope } from './scope.svelte.ts';
  let { language = true }: { language?: boolean } = $props();
</script>

<p class="mb-4 text-sm text-muted" data-testid="scope">{language ? m.sx_scope_note({ site: scope.site, locale: scope.locale.toUpperCase() }) : m.sx_scope_site({ site: scope.site })}</p>
