<script lang="ts">
  import { untrack } from 'svelte';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Dialog from '#lib/components/ui/Dialog.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import Select from '#lib/components/ui/Select.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import Textarea from '#lib/components/ui/Textarea.svelte';
  import { api, SessionEndedError } from '#lib/api.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import { errorText, report } from '#lib/structure/errors.ts';
  import Field from '#lib/structure/Field.svelte';
  import { CHANNELS, contactTitle, eraseConfirmed, erasePhrase, LIFECYCLES } from './contacts.ts';
  import type { ContactDetail } from './types.ts';

  /** One person: identities, consent log, touch log, edit, add identity, and erasure with a typed confirmation. `uuid` null = closed. */
  let { uuid = $bindable<string | null>(null), onchanged }: { uuid?: string | null; onchanged: () => void } = $props();
  const locale = getLocale();
  let open = $state(false);
  let c = $state<ContactDetail | null>(null);
  let loading = $state(false);
  let error = $state('');
  let busy = $state(false);
  let name = $state('');
  let lifecycle = $state('subscriber');
  let notes = $state('');
  let idChannel = $state('email');
  let idValue = $state('');
  let eraseOpen = $state(false);
  let typed = $state('');

  const lifecycleOptions = $derived(LIFECYCLES.map((v) => ({ value: v, label: t(`au_lc_${v}`) })));
  const channelOptions = $derived(CHANNELS.map((v) => ({ value: v, label: t(`au_ch_${v}`) })));
  const dirty = $derived(!!c && (name !== c.display_name || lifecycle !== c.lifecycle_code || notes !== c.notes));
  const phrase = $derived(c ? erasePhrase({ display_name: c.display_name, identities: c.identities }) : '');

  function fill(d: ContactDetail): void {
    c = d;
    name = d.display_name;
    lifecycle = d.lifecycle_code;
    notes = d.notes;
  }
  async function load(id: string): Promise<void> {
    loading = true;
    error = '';
    try {
      fill((await api.get<{ item: ContactDetail }>(`/api/contacts/${id}`)).item);
    } catch (e) {
      if (!(e instanceof SessionEndedError)) error = errorText(e);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    const id = uuid;
    untrack(() => {
      if (id) {
        c = null;
        idValue = '';
        typed = '';
        open = true;
        void load(id);
      } else open = false;
    });
  });
  $effect(() => {
    if (!open && uuid) uuid = null;
  });

  async function save(): Promise<void> {
    if (!c || !dirty) return;
    busy = true;
    try {
      fill((await api.patch<{ item: ContactDetail }>(`/api/contacts/${c.uuid}`, { row_version: c.row_version, display_name: name, lifecycle_code: lifecycle, notes })).item);
      toasts.push(m.au_saved(), 'success');
      onchanged();
    } catch (e) {
      if (report(e) && uuid) await load(uuid);
    } finally {
      busy = false;
    }
  }
  async function addIdentity(): Promise<void> {
    if (!c || !idValue.trim()) return;
    busy = true;
    try {
      fill((await api.post<{ item: ContactDetail }>(`/api/contacts/${c.uuid}/identities`, { channel: idChannel, value: idValue.trim() })).item);
      idValue = '';
      toasts.push(m.au_identity_added(), 'success');
      onchanged();
    } catch (e) {
      report(e);
    } finally {
      busy = false;
    }
  }
  async function erase(): Promise<void> {
    if (!c || !eraseConfirmed(typed, phrase)) return;
    busy = true;
    try {
      const r = await api.post<{ suppressed_emails: number; messages_blanked: boolean }>(`/api/contacts/${c.uuid}/erase`, { row_version: c.row_version, confirm: true });
      toasts.push(m.au_erased_done({ n: r.suppressed_emails }), 'success', 8000);
      eraseOpen = false;
      open = false;
      onchanged();
    } catch (e) {
      report(e);
    } finally {
      busy = false;
    }
  }
  const when = (iso: string): string => new Date(iso).toLocaleString(locale);
</script>

<Dialog bind:open title={c ? contactTitle(c.display_name, c.identities[0]?.normalized, m.au_unnamed()) : m.au_contact()} class="w-[min(94vw,56rem)]!">
  <div class="flex flex-col gap-5" data-testid="contact-detail" data-uuid={c?.uuid}>
    {#if loading && !c}
      <div class="h-40 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
    {:else if error && !c}
      <p role="alert" class="text-danger-text">{error}</p>
    {:else if c}
      {#if c.merged_into}<p class="rounded-card border border-line bg-surface-muted px-3 py-2 text-sm" role="status">{m.au_merged_note()}</p>{/if}
      <form
        class="grid gap-3 sm:grid-cols-2"
        onsubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label={m.au_c_name()} id="c-name"><Input id="c-name" bind:value={name} maxlength={200} data-testid="c-name" /></Field>
        <div class="flex flex-col gap-1"><span class="text-sm font-medium text-strong">{m.au_c_lifecycle()}</span><Select label={m.au_c_lifecycle()} options={lifecycleOptions} bind:value={lifecycle} class="w-full" /></div>
        <div class="sm:col-span-2"><Field label={m.au_c_notes()} id="c-notes"><Textarea id="c-notes" rows={3} maxlength={5000} bind:value={notes} data-testid="c-notes" /></Field></div>
        <div class="flex items-center justify-between gap-2 sm:col-span-2">
          <span class="text-xs text-muted">{#if c.is_test}<Badge tone="warn">{m.au_test()}</Badge>{/if} {m.au_c_created({ when: when(c.created_at_utc) })}</span>
          <Button type="submit" disabled={busy || !dirty} data-testid="c-save">{m.au_save()}</Button>
        </div>
      </form>

      <section aria-labelledby="c-ids" class="flex flex-col gap-2">
        <h3 id="c-ids" class="text-sm font-semibold text-strong">{m.au_identities()}</h3>
        {#if !c.identities.length}
          <p class="text-sm text-muted">{m.au_identities_none()}</p>
        {:else}
          <Table caption={m.au_identities()}>
            <thead><tr><th>{m.au_ch()}</th><th>{m.au_value()}</th><th>{m.au_source()}</th><th>{m.au_added()}</th></tr></thead>
            <tbody data-testid="identity-rows">
              {#each c.identities as i, k (k)}
                <tr><td>{t(`au_ch_${i.channel}`)}{#if i.is_primary} <Badge>{m.au_primary()}</Badge>{/if}</td><td class="font-mono text-xs break-all">{i.normalized}</td><td class="text-xs text-muted">{i.source}</td><td class="text-xs text-muted">{when(i.created_at_utc)}</td></tr>
              {/each}
            </tbody>
          </Table>
        {/if}
        <form
          class="flex flex-wrap items-end gap-2"
          onsubmit={(e) => {
            e.preventDefault();
            void addIdentity();
          }}
        >
          <div class="flex flex-col gap-1"><span class="text-sm font-medium text-strong">{m.au_ch()}</span><Select label={m.au_ch()} options={channelOptions} bind:value={idChannel} /></div>
          <Field label={m.au_value()} id="c-idv"><Input id="c-idv" bind:value={idValue} maxlength={500} data-testid="c-idv" /></Field>
          <Button type="submit" variant="outline" disabled={busy || !idValue.trim()} data-testid="c-idadd">{m.au_identity_add()}</Button>
        </form>
      </section>

      <div class="grid gap-5 md:grid-cols-2">
        <section aria-labelledby="c-consent" class="flex min-w-0 flex-col gap-2">
          <h3 id="c-consent" class="text-sm font-semibold text-strong">{m.au_consent()}</h3>
          <p class="text-xs text-muted">{m.au_consent_help()}</p>
          {#if !c.consent.length}
            <p class="text-sm text-muted">{m.au_consent_none()}</p>
          {:else}
            <ul class="flex flex-col gap-1 text-sm" data-testid="consent-log">
              {#each c.consent as x, k (k)}<li><Badge tone={x.basis === 'withdrawn' ? 'warn' : 'ok'}>{t(`au_basis_${x.basis}`)}</Badge> {t(`au_ch_${x.channel}`)} <span class="text-xs text-muted">· {x.source_text} · {when(x.created_at_utc)}</span></li>{/each}
            </ul>
          {/if}
        </section>
        <section aria-labelledby="c-touch" class="flex min-w-0 flex-col gap-2">
          <h3 id="c-touch" class="text-sm font-semibold text-strong">{m.au_touches()}</h3>
          <p class="text-xs text-muted">{m.au_touches_help()}</p>
          {#if !c.touches.length}
            <p class="text-sm text-muted">{m.au_touches_none()}</p>
          {:else}
            <ul class="flex flex-col gap-1 text-sm" data-testid="touch-log">
              {#each c.touches as x, k (k)}<li>{t(`au_touch_${x.touch}`)} <span class="text-xs text-muted">· {x.source_table} · {when(x.occurred_at_utc)}</span></li>{/each}
            </ul>
          {/if}
        </section>
      </div>

      <section class="flex flex-col gap-2 rounded-card border border-danger px-4 py-3" aria-labelledby="c-erase">
        <h3 id="c-erase" class="text-sm font-semibold text-danger-text">{m.au_erase_title()}</h3>
        <p class="text-sm text-muted">{m.au_erase_short()}</p>
        <div><Button variant="danger" disabled={busy} onclick={() => ((typed = ''), (eraseOpen = true))} data-testid="erase-open">{m.au_erase_btn()}</Button></div>
      </section>
    {/if}
  </div>
</Dialog>

<Dialog bind:open={eraseOpen} title={m.au_erase_title()}>
  <form
    class="flex flex-col gap-3"
    data-testid="erase-dialog"
    onsubmit={(e) => {
      e.preventDefault();
      void erase();
    }}
  >
    <p class="text-sm">{m.au_erase_what()}</p>
    <ul class="list-inside list-disc text-sm text-muted">
      <li>{m.au_erase_l1()}</li>
      <li>{m.au_erase_l2()}</li>
      <li>{m.au_erase_l3()}</li>
      <li>{m.au_erase_l4()}</li>
    </ul>
    <p class="text-sm font-medium text-danger-text">{m.au_erase_final()}</p>
    <Field label={m.au_erase_type({ phrase })} id="erase-typed"><Input id="erase-typed" bind:value={typed} autocomplete="off" data-testid="erase-typed" /></Field>
    <div class="flex justify-end gap-2">
      <Button variant="outline" onclick={() => (eraseOpen = false)}>{m.sx_cancel()}</Button>
      <Button type="submit" variant="danger" disabled={busy || !eraseConfirmed(typed, phrase)} data-testid="erase-confirm">{m.au_erase_btn()}</Button>
    </div>
  </form>
</Dialog>
