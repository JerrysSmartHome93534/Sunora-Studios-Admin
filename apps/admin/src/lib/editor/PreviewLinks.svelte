<script lang="ts">
  // Shareable preview links: create (the address is shown once), copy, revoke; expiry shown in local time.
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import { getLocale, m } from '#lib/i18n.ts';
  import { contentApi } from './content-api.ts';
  import { errorText } from './errors.ts';
  import type { PreviewLinkRow } from './types.ts';

  let { uuid }: { uuid: string } = $props();
  let rows = $state<PreviewLinkRow[]>([]);
  let fresh = $state<{ url: string; expires_at: string } | null>(null);
  let error = $state('');
  let copied = $state(false);
  const when = (iso: string) => new Date(iso).toLocaleString(getLocale());

  async function load(): Promise<void> {
    try {
      rows = await contentApi.previewLinks(uuid);
    } catch (e) {
      error = errorText(e);
    }
  }
  $effect(() => {
    void uuid;
    void load();
  });
  async function create(): Promise<void> {
    try {
      fresh = await contentApi.previewLink(uuid);
      copied = false;
      await load();
    } catch (e) {
      error = errorText(e);
    }
  }
  async function copy(): Promise<void> {
    if (!fresh) return;
    try {
      await navigator.clipboard.writeText(fresh.url);
      copied = true;
    } catch {
      error = m.ed_pl_copy_failed();
    }
  }
  async function revoke(id: string): Promise<void> {
    try {
      await contentApi.revokeLink(uuid, id);
      await load();
    } catch (e) {
      error = errorText(e);
    }
  }
</script>

<div class="flex flex-col gap-3" data-testid="preview-links">
  <p class="text-sm text-muted">{m.ed_pl_intro()}</p>
  <div><Button variant="outline" onclick={create} data-testid="create-preview-link">{m.ed_pl_create()}</Button></div>
  {#if error}<p class="text-sm text-danger-text" role="alert">{error}</p>{/if}
  {#if fresh}
    <div class="rounded-card border border-line bg-surface-muted p-3 text-sm">
      <p class="mb-1 font-medium text-strong">{m.ed_pl_once()}</p>
      <p class="break-all" data-testid="preview-link-url">{fresh.url}</p>
      <p class="text-xs text-muted">{m.ed_pl_expires({ when: when(fresh.expires_at) })}</p>
      <Button size="sm" class="mt-2" onclick={copy}>{copied ? m.ed_pl_copied() : m.ed_pl_copy()}</Button>
    </div>
  {/if}
  <ul class="flex flex-col gap-1">
    {#each rows as r (r.uuid)}
      <li class="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone={r.status === 'active' ? 'ok' : 'neutral'}>{r.status === 'active' ? m.ed_pl_active() : r.status === 'expired' ? m.ed_pl_expired() : m.ed_pl_revoked()}</Badge>
        <span class="flex-1">{m.ed_pl_expires({ when: when(r.expires_at) })} · {r.created_by}</span>
        {#if r.status === 'active'}<Button variant="ghost" size="sm" onclick={() => revoke(r.uuid)}>{m.ed_pl_revoke()}</Button>{/if}
      </li>
    {/each}
  </ul>
</div>
