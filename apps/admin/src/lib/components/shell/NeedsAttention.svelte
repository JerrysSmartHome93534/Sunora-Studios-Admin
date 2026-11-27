<script lang="ts">
  import Bell from '@lucide/svelte/icons/bell';
  import { m } from '#lib/i18n.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { overview } from '#lib/stores/overview.svelte.ts';
  import Badge from '../ui/Badge.svelte';
  import Button from '../ui/Button.svelte';
  import DropdownMenu, { type MenuItem } from '../ui/DropdownMenu.svelte';

  const count = $derived(overview.attentionCount);
  const items = $derived.by((): MenuItem[] => {
    const a = overview.data?.needs_attention;
    if (!a) return [];
    const rows: MenuItem[] = [];
    if (a.new_messages) rows.push({ label: m.attn_new_messages({ count: a.new_messages }), href: context.href('/messages') });
    if (a.drafts_awaiting_review) rows.push({ label: m.attn_drafts({ count: a.drafts_awaiting_review }), href: context.href('/pages') });
    if (a.health_failures) rows.push({ label: m.attn_health({ count: a.health_failures }), href: context.href('/sites') });
    if (a.contact_match_pending) rows.push({ label: m.attn_contacts({ count: a.contact_match_pending }), href: context.href('/contacts') });
    if (a.failed_purge_jobs) rows.push({ label: m.attn_failed_purges({ count: a.failed_purge_jobs }), href: context.href('/budget') });
    return rows.length ? rows : [{ label: m.attn_none(), disabled: true }];
  });
</script>

<DropdownMenu {items} label={count ? m.attn_count({ count }) : m.attn_label()}>
  {#snippet trigger(props)}
    <Button {...props} variant="ghost" size="sm" class="relative gap-1.5" data-testid="needs-attention">
      <Bell class="size-4" aria-hidden="true" />
      {#if count}<Badge tone="danger">{count}</Badge>{/if}
    </Button>
  {/snippet}
</DropdownMenu>
