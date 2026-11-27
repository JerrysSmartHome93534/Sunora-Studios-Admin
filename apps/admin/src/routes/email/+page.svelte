<script lang="ts">
  import { untrack } from 'svelte';
  import Mail from '@lucide/svelte/icons/mail';
  import Empty from '#lib/components/shell/Empty.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Select from '#lib/components/ui/Select.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import HelpNote from '#lib/structure/HelpNote.svelte';
  import type { OutboxRow } from '#lib/audience/types.ts';

  const locale = getLocale();
  let items = $state<OutboxRow[]>([]);
  let provider = $state<string | null>(null);
  let next = $state<string | null>(null);
  let status = $state('all');
  let loading = $state(true);
  let more = $state(false);
  let error = $state<string | null>(null);
  const statuses = ['queued', 'sending', 'sent', 'failed', 'cancelled'];
  const options = $derived([{ value: 'all', label: m.au_status_all() }, ...statuses.map((v) => ({ value: v, label: t(`au_ob_${v}`) }))]);

  async function load(append = false): Promise<void> {
    if (append) more = true;
    else loading = true;
    error = null;
    try {
      const r = await api.get<{ provider: string | null; items: OutboxRow[]; next_cursor: string | null }>('/api/email/outbox', { status: status === 'all' ? null : status, limit: 30, cursor: append ? next : null });
      provider = r.provider;
      items = append ? [...items, ...r.items] : r.items;
      next = r.next_cursor;
    } catch (e) {
      if (!(e instanceof SessionEndedError)) error = e instanceof ApiError ? e.code : 'network';
    } finally {
      loading = false;
      more = false;
    }
  }
  $effect(() => {
    void status;
    untrack(() => void load());
  });
  const tone = (s: string) => (s === 'sent' ? 'ok' : s === 'failed' ? 'danger' : s === 'queued' ? 'warn' : 'neutral');
  const when = (iso: string): string => new Date(iso).toLocaleString(locale);
</script>

<PageHead title={t('sec_email')} lede={t('help_email')} />
<HelpNote id="email">
  <p>{m.au_email_help_1()}</p>
  <p>{m.au_email_help_2()}</p>
</HelpNote>

{#if !loading}
  <p class="mb-4 rounded-card border border-line bg-surface px-4 py-3 text-sm" data-testid="email-provider" role="status">{provider ? m.au_email_provider({ provider }) : m.au_email_no_provider()}</p>
{/if}
<div class="mb-3"><Select bind:value={status} {options} label={m.au_col_status()} /></div>

{#if error && !items.length}
  <LoadError detail={error} onretry={() => load()} />
{:else if loading && !items.length}
  <div class="h-32 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
{:else if !items.length}
  <Empty icon={Mail} title={m.au_email_empty()} hint={m.au_email_empty_hint()} />
{:else}
  <Table caption={m.au_email_table()}>
    <thead><tr><th>{m.au_email_to()}</th><th>{m.au_email_subject()}</th><th>{m.au_col_status()}</th><th>{m.au_email_attempts()}</th><th>{m.au_col_site()}</th><th>{m.au_email_queued()}</th></tr></thead>
    <tbody data-testid="outbox-rows">
      {#each items as e (e.uuid)}
        <tr>
          <td class="break-all">{e.to_address}{#if e.is_test} <Badge tone="warn">{m.au_test()}</Badge>{/if}</td>
          <td class="max-w-xs truncate" title={e.subject}>{e.subject}</td>
          <td><Badge tone={tone(e.status)}>{t(`au_ob_${e.status}`)}</Badge>{#if e.last_error}<span class="block text-xs text-danger-text">{e.last_error}</span>{/if}</td>
          <td class="tabular-nums">{e.attempts}</td>
          <td>{e.site ?? '—'}</td>
          <td class="text-xs text-muted">{when(e.created_at_utc)}</td>
        </tr>
      {/each}
    </tbody>
  </Table>
  {#if next}<div class="mt-4 flex justify-center"><Button variant="outline" disabled={more} onclick={() => load(true)}>{m.au_load_more()}</Button></div>{/if}
{/if}
