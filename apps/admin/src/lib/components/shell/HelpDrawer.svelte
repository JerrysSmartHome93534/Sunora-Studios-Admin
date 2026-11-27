<script lang="ts">
  import { page } from '$app/state';
  import { m, t } from '#lib/i18n.ts';
  import { sectionForPath, sectionLabel } from '#lib/sections.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { ui } from '#lib/stores/ui.svelte.ts';
  import Sheet from '../ui/Sheet.svelte';

  const section = $derived(sectionForPath(page.url.pathname, session.data?.collections));
  const name = $derived(section ? sectionLabel(section, t) : m.not_found_title());
</script>

<Sheet bind:open={ui.help} title={m.help_title({ section: name })}>
  <p class="text-fg">{section ? t(section.helpKey) : m.not_found_body()}</p>
  <p class="mt-4 text-sm text-muted">{m.help_shortcuts_hint()}</p>
</Sheet>
