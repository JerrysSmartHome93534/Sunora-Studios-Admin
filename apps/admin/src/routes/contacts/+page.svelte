<script lang="ts">
  import { untrack } from 'svelte';
  import Plus from '@lucide/svelte/icons/plus';
  import Users from '@lucide/svelte/icons/users';
  import { page } from '$app/state';
  import Empty from '#lib/components/shell/Empty.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Dialog from '#lib/components/ui/Dialog.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import Select from '#lib/components/ui/Select.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import Textarea from '#lib/components/ui/Textarea.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { takeCreateFlag } from '#lib/create-flag.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import { report } from '#lib/structure/errors.ts';
  import Field from '#lib/structure/Field.svelte';
  import HelpNote from '#lib/structure/HelpNote.svelte';
  import ContactDetail from '#lib/audience/ContactDetail.svelte';
  import { CHANNELS, contactTitle, LIFECYCLES } from '#lib/audience/contacts.ts';
  import DuplicatesPanel from '#lib/audience/DuplicatesPanel.svelte';
  import ImportPanel from '#lib/audience/ImportPanel.svelte';
  import SuppressionPanel from '#lib/audience/SuppressionPanel.svelte';
  import type { ContactRow } from '#lib/audience/types.ts';

  const locale = getLocale();
  type Tab = 'people' | 'duplicates' | 'suppression' | 'import';
  const TABS: Tab[] = ['people', 'duplicates', 'suppression', 'import'];
  let tab = $state<Tab>('people');
  let items = $state<ContactRow[]>([]);
  let next = $state<string | null>(null);
  let loading = $state(true);
  let more = $state(false);
  let error = $state<string | null>(null);
  let q = $state('');
  let lifecycle = $state('all');
  let openId = $state<string | null>(null);
  let dupCount = $state<number | null>(null);

  const lifecycleOptions = $derived([{ value: 'all', label: m.au_lc_all() }, ...LIFECYCLES.map((v) => ({ value: v, label: t(`au_lc_${v}`) }))]);

  let seq = 0;
  async function load(append = false): Promise<void> {
    const mine = ++seq;
    if (append) more = true;
    else loading = true;
    error = null;
    try {
      const r = await api.get<{ items: ContactRow[]; next_cursor: string | null }>('/api/contacts', { q: q.trim(), lifecycle: lifecycle === 'all' ? null : lifecycle, limit: 30, cursor: append ? next : null });
      if (mine !== seq) return;
      items = append ? [...items, ...r.items] : r.items;
      next = r.next_cursor;
    } catch (e) {
      if (mine === seq && !(e instanceof SessionEndedError)) error = e instanceof ApiError ? e.code : 'network';
    } finally {
      if (mine === seq) {
        loading = false;
        more = false;
      }
    }
  }
  async function loadDupCount(): Promise<void> {
    try {
      dupCount = (await api.get<{ items: unknown[] }>('/api/contacts/duplicates', { status: 'open' })).items.length;
    } catch {
      dupCount = null;
    }
  }
  const refresh = (): void => void Promise.all([load(), loadDupCount()]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    void [q, lifecycle];
    untrack(() => {
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 250);
    });
    return () => clearTimeout(timer);
  });
  $effect(() => untrack(() => void loadDupCount()));

  // ---- create ----
  let createOpen = $state(false);
  let cName = $state('');
  let cLifecycle = $state('subscriber');
  let cEmail = $state('');
  let cChannel = $state('phone');
  let cValue = $state('');
  let cNotes = $state('');
  let cConsent = $state(false);
  let busy = $state(false);
  const channelOptions = $derived(CHANNELS.filter((c) => c !== 'email').map((v) => ({ value: v, label: t(`au_ch_${v}`) })));
  const createOk = $derived(cName.trim() !== '' || cEmail.trim() !== '' || cValue.trim() !== '');
  function openCreate(): void {
    cName = '';
    cLifecycle = 'subscriber';
    cEmail = '';
    cChannel = 'phone';
    cValue = '';
    cNotes = '';
    cConsent = false;
    createOpen = true;
  }
  $effect(() => {
    if (takeCreateFlag(page.url)) untrack(openCreate);
  });
  async function create(): Promise<void> {
    if (!createOk) return;
    busy = true;
    try {
      const identities = [...(cEmail.trim() ? [{ channel: 'email', value: cEmail.trim() }] : []), ...(cValue.trim() ? [{ channel: cChannel, value: cValue.trim() }] : [])];
      const r = await api.post<{ item: { uuid: string } }>('/api/contacts', {
        display_name: cName.trim(),
        lifecycle_code: cLifecycle,
        notes: cNotes,
        identities,
        consent_channels: cConsent && cEmail.trim() ? ['email'] : [],
      });
      createOpen = false;
      toasts.push(m.au_contact_created(), 'success');
      refresh();
      openId = r.item.uuid;
    } catch (e) {
      report(e);
    } finally {
      busy = false;
    }
  }
  const when = (iso: string): string => new Date(iso).toLocaleDateString(locale);
</script>

<PageHead title={t('sec_contacts')} lede={t('help_contacts')}>
  {#snippet actions()}<Button onclick={openCreate} data-testid="contact-new"><Plus class="size-4" aria-hidden="true" />{m.au_contact_new()}</Button>{/snippet}
</PageHead>
<HelpNote id="contacts">
  <p>{m.au_contacts_help_1()}</p>
  <p>{m.au_contacts_help_2()}</p>
  <p>{m.au_contacts_help_3()}</p>
</HelpNote>

<div class="mb-4 flex flex-wrap gap-1" role="group" aria-label={m.au_contacts_tabs()}>
  {#each TABS as x (x)}
    <button type="button" class="rounded-card border border-line px-3 py-1.5 text-sm font-medium hover:bg-surface-muted aria-pressed:border-ring aria-pressed:bg-surface-muted aria-pressed:text-strong" aria-pressed={tab === x} onclick={() => (tab = x)} data-testid="ctab-{x}">
      {t(`au_ctab_${x}`)}{#if x === 'duplicates' && dupCount}<span class="ml-1.5 text-xs text-muted tabular-nums">({dupCount})</span>{/if}
    </button>
  {/each}
</div>

{#if tab === 'people'}
  <form class="mb-4 flex flex-wrap items-center gap-2" role="search" onsubmit={(e) => (e.preventDefault(), void load())}>
    <Input type="search" bind:value={q} placeholder={m.au_search_contacts()} aria-label={m.au_search_contacts()} class="w-72 max-w-full" data-testid="contact-q" />
    <Select bind:value={lifecycle} options={lifecycleOptions} label={m.au_c_lifecycle()} />
  </form>
  {#if error && !items.length}
    <LoadError detail={error} onretry={() => load()} />
  {:else if loading && !items.length}
    <div class="h-40 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
  {:else if !items.length}
    {#if q.trim() || lifecycle !== 'all'}
      <Empty icon={Users} title={m.au_contacts_none_found()} hint={m.au_contacts_none_found_hint()} />
    {:else}
      <Empty icon={Users} title={m.au_contacts_empty()} hint={m.au_contacts_empty_hint()}><Button onclick={openCreate}>{m.au_contact_new()}</Button></Empty>
    {/if}
  {:else}
    <Table caption={m.au_contacts_table()}>
      <thead><tr><th>{m.au_c_name()}</th><th>{m.au_col_email()}</th><th>{m.au_c_lifecycle()}</th><th>{m.au_updated()}</th></tr></thead>
      <tbody data-testid="contact-rows">
        {#each items as c (c.uuid)}
          <tr data-uuid={c.uuid}>
            <td><button type="button" class="text-left font-medium text-accent underline" onclick={() => (openId = c.uuid)} data-testid="contact-open">{contactTitle(c.display_name, c.email, m.au_unnamed())}</button>{#if c.is_test} <Badge tone="warn">{m.au_test()}</Badge>{/if}</td>
            <td class="text-muted">{c.email ?? '—'}</td>
            <td><Badge>{t(`au_lc_${c.lifecycle_code}`)}</Badge></td>
            <td class="text-xs text-muted">{when(c.modified_at_utc)}</td>
          </tr>
        {/each}
      </tbody>
    </Table>
    {#if next}<div class="mt-4 flex justify-center"><Button variant="outline" disabled={more} onclick={() => load(true)} data-testid="contacts-more">{m.au_load_more()}</Button></div>{/if}
  {/if}
{:else if tab === 'duplicates'}
  <DuplicatesPanel onopen={(u) => (openId = u)} onchanged={refresh} />
{:else if tab === 'suppression'}
  <SuppressionPanel />
{:else}
  <ImportPanel onchanged={refresh} />
{/if}

<ContactDetail bind:uuid={openId} onchanged={refresh} />

<Dialog bind:open={createOpen} title={m.au_contact_new()}>
  <form
    class="flex flex-col gap-3"
    data-testid="contact-create"
    onsubmit={(e) => {
      e.preventDefault();
      void create();
    }}
  >
    <Field label={m.au_c_name()} id="n-name"><Input id="n-name" bind:value={cName} maxlength={200} data-testid="n-name" /></Field>
    <Field label={m.au_col_email()} id="n-email" help={m.au_c_email_help()}><Input id="n-email" type="email" bind:value={cEmail} maxlength={320} data-testid="n-email" /></Field>
    <div class="flex flex-wrap items-end gap-2">
      <div class="flex flex-col gap-1"><span class="text-sm font-medium text-strong">{m.au_ch()}</span><Select label={m.au_ch()} options={channelOptions} bind:value={cChannel} /></div>
      <Field label={m.au_value()} id="n-value"><Input id="n-value" bind:value={cValue} maxlength={500} data-testid="n-value" /></Field>
    </div>
    <div class="flex flex-col gap-1"><span class="text-sm font-medium text-strong">{m.au_c_lifecycle()}</span><Select label={m.au_c_lifecycle()} options={lifecycleOptions.slice(1)} bind:value={cLifecycle} class="w-full" /></div>
    <Field label={m.au_c_notes()} id="n-notes"><Textarea id="n-notes" rows={3} maxlength={5000} bind:value={cNotes} /></Field>
    <label class="flex items-start gap-2 text-sm"><input type="checkbox" class="mt-1" bind:checked={cConsent} disabled={!cEmail.trim()} />{m.au_c_consent_email()}</label>
    <div class="flex justify-end gap-2">
      <Button variant="outline" onclick={() => (createOpen = false)}>{m.sx_cancel()}</Button>
      <Button type="submit" disabled={busy || !createOk} data-testid="contact-create-save">{m.au_contact_create()}</Button>
    </div>
  </form>
</Dialog>
