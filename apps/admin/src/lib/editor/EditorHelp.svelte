<script lang="ts">
  // The editor's help drawer: how saving, publishing, preview, revisions and assistant drafts work.
  import Sheet from '#lib/components/ui/Sheet.svelte';
  import { m } from '#lib/i18n.ts';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  const topics = [
    [m.ed_help_save_t, m.ed_help_save],
    [m.ed_help_publish_t, m.ed_help_publish],
    [m.ed_help_blocks_t, m.ed_help_blocks],
    [m.ed_help_preview_t, m.ed_help_preview],
    [m.ed_help_rev_t, m.ed_help_rev],
    [m.ed_help_ai_t, m.ed_help_ai],
    [m.ed_help_tr_t, m.ed_help_tr],
  ] as const;
</script>

<Sheet bind:open title={m.ed_help_title()}>
  <div class="flex flex-col gap-4 text-sm text-fg">
    {#each topics as [title, body] (title)}
      <section><h3 class="mb-1 font-semibold text-strong">{title()}</h3><p>{body()}</p></section>
    {/each}
  </div>
</Sheet>
