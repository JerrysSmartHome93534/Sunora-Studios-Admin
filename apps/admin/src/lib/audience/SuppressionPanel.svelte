<script lang="ts">
  import { untrack } from 'svelte';
  import ShieldOff from '@lucide/svelte/icons/shield-off';
  import Empty from '#lib/components/shell/Empty.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import Select from '#lib/components/ui/Select.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import { report } from '#lib/structure/errors.ts';
  import Field from '#lib/structure/Field.svelte';
  import { SUPPRESSION_REASONS } from './contacts.ts';
  import type { SuppressionRow } from './types.ts';

  /** Addresses that must never be added or emailed again. Only a one-way hash is stored, never the address. */
  const locale = getLocale();
  let items = $state<SuppressionRow[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let email = $state('');
  let reason = $state('manual');
  let busy = $state(false);
  const reasons = $derived(SUPPRESSION_REASONS.map((v) => ({ value: v, label: t(`au_supp_${v}`) })));

  async function load(): Promise<void> {
    loading = true;
    error = null;
    try {
      items = (await api.get<{ items: SuppressionRow[] }>('/api/contacts/suppression', { limit: 100 })).items;
    } catch (e) {
      if (!(e instanceof SessionEndedError)) error = e instanceof ApiError ? e.code : 'network';
    } finally {
      loading = false;
    }
  }
  $effect(() => untrack(() => void load()));
  async function add(): Promise<void> {
    if (!email.trim()) return;
    busy = true;
    try {
      await api.post('/api/contacts/suppression', { email: email.trim(), reason });
      email = '';
      toasts.push(m.au_supp_added(), 'success');
      await load();
    } catch (e) {
      report(e);
    } finally {
      busy = false;
    }
  }
</script>

<div class="flex flex-col gap-3" data-testid="suppression">
  <p class="max-w-prose text-sm text-muted">{m.au_supp_help()}</p>
  <form
    class="flex flex-wrap items-end gap-2"
    onsubmit={(e) => {
      e.preventDefault();
      void add();
    }}
  >
    <Field label={m.au_supp_email()} id="s-email"><Input id="s-email" type="email" bind:value={email} maxlength={320} data-testid="s-email" /></Field>
    <div class="flex flex-col gap-1"><span class="text-sm font-medium text-strong">{m.au_supp_reason()}</span><Select label={m.au_supp_reason()} options={reasons} bind:value={reason} /></div>
    <Button type="submit" disabled={busy || !email.trim()} data-testid="s-add">{m.au_supp_add()}</Button>
  </form>
  {#if error && !items.length}
    <LoadError detail={error} onretry={load} />
  {:else if loading && !items.length}
    <div class="h-24 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
  {:else if !items.length}
    <Empty icon={ShieldOff} title={m.au_supp_empty()} hint={m.au_supp_empty_hint()} />
  {:else}
    <Table caption={m.au_supp_table()}>
      <thead><tr><th>{m.au_supp_hash()}</th><th>{m.au_supp_reason()}</th><th>{m.au_added()}</th></tr></thead>
      <tbody data-testid="supp-rows">
        {#each items as r (r.hash)}
          <tr><td class="font-mono text-xs" title={r.hash}>{r.hash.slice(0, 12)}…</td><td>{t(`au_supp_${r.reason}`)}</td><td class="text-xs text-muted">{new Date(r.created_at_utc).toLocaleString(locale)}</td></tr>
        {/each}
      </tbody>
    </Table>
  {/if}
</div>
