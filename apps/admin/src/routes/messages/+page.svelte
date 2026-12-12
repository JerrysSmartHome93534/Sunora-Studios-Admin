<script lang="ts">
  import { untrack } from 'svelte';
  import { page } from '$app/state';
  import Archive from '@lucide/svelte/icons/archive';
  import Inbox from '@lucide/svelte/icons/inbox';
  import MailOpen from '@lucide/svelte/icons/mail-open';
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import Empty from '#lib/components/shell/Empty.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Panel from '#lib/components/shell/Panel.svelte';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Select from '#lib/components/ui/Select.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import { report } from '#lib/structure/errors.ts';
  import HelpNote from '#lib/structure/HelpNote.svelte';
  import type { FormEntry, InboxCounts, MessageEntry, MessageStatus, SignupEntry } from '#lib/audience/types.ts';

  const locale = getLocale();
  type Tab = 'new' | 'read' | 'archived' | 'signups';
  const TABS: Tab[] = ['new', 'read', 'archived', 'signups'];
  const param = (k: string): string => page.url.searchParams.get(k) ?? '';

  let tab = $state<Tab>((TABS as string[]).includes(param('tab')) ? (param('tab') as Tab) : 'new');
  let site = $state(param('site') || context.site);
  let form = $state(param('form'));
  let includeTest = $state(param('include_test') === '1');
  let forms = $state<FormEntry[]>([]);
  let counts = $state<InboxCounts | null>(null);
  let messages = $state<MessageEntry[]>([]);
  let signups = $state<SignupEntry[]>([]);
  let next = $state<string | null>(null);
  let selected = $state<string | null>(null);
  let loading = $state(true);
  let more = $state(false);
  let error = $state<string | null>(null);
  let busy = $state(false);

  const sites = $derived(session.data?.sites ?? []);
  const siteOptions = $derived([{ value: '', label: m.au_all_sites() }, ...sites.map((s) => ({ value: s.site_code, label: s.site_code }))]);
  const formOptions = $derived([{ value: '', label: m.au_all_forms() }, ...forms.filter((f) => !site || f.site_code === site).map((f) => ({ value: f.form_code, label: f.display }))]);
  const current = $derived(messages.find((x) => x.uuid === selected) ?? null);

  let seq = 0;
  async function load(append = false): Promise<void> {
    const mine = ++seq;
    if (append) more = true;
    else loading = true;
    error = null;
    try {
      const common = { site: site || null, include_test: includeTest ? 1 : null, limit: 30, cursor: append ? next : null };
      if (tab === 'signups') {
        const r = await api.get<{ items: SignupEntry[]; next_cursor: string | null }>('/api/inbox/signups', common);
        if (mine !== seq) return;
        signups = append ? [...signups, ...r.items] : r.items;
        next = r.next_cursor;
      } else {
        const r = await api.get<{ items: MessageEntry[]; next_cursor: string | null }>('/api/inbox/messages', { ...common, status: tab, form: form || null });
        if (mine !== seq) return;
        messages = append ? [...messages, ...r.items] : r.items;
        next = r.next_cursor;
        if (!messages.some((x) => x.uuid === selected)) selected = messages[0]?.uuid ?? null;
      }
    } catch (e) {
      if (mine === seq && !(e instanceof SessionEndedError)) error = e instanceof ApiError ? e.code : 'network';
    } finally {
      if (mine === seq) {
        loading = false;
        more = false;
      }
    }
  }
  async function loadCounts(): Promise<void> {
    try {
      counts = await api.get<InboxCounts>('/api/inbox/counts', { include_test: includeTest ? 1 : null });
    } catch {
      counts = null;
    }
  }
  $effect(() => {
    void [tab, site, form, includeTest];
    untrack(() => {
      void load();
      void loadCounts();
    });
  });
  $effect(() => {
    untrack(() => void api.get<{ items: FormEntry[] }>('/api/forms').then((r) => (forms = r.items)).catch(() => undefined));
  });

  async function setStatus(msg: MessageEntry, status: MessageStatus): Promise<void> {
    busy = true;
    try {
      await api.patch(`/api/inbox/messages/${msg.uuid}`, { row_version: msg.row_version, status });
      toasts.push(t(`au_msg_moved_${status}`), 'success');
      await Promise.all([load(), loadCounts()]);
    } catch (e) {
      if (report(e)) await load();
    } finally {
      busy = false;
    }
  }

  const when = (iso: string): string => new Date(iso).toLocaleString(locale);
  const snippet = (b: string): string => b.replace(/\s+/g, ' ').slice(0, 120);
  const fieldText = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'boolean' ? (v ? m.au_yes() : m.au_no()) : JSON.stringify(v));
  const tabLabel = (x: Tab): string => (x === 'signups' ? m.au_tab_signups() : t(`au_status_${x}`));
</script>

<PageHead title={t('sec_messages')} lede={t('help_messages')} />
<HelpNote id="messages">
  <p>{m.au_inbox_help_1()}</p>
  <p>{m.au_inbox_help_2()}</p>
</HelpNote>

<div class="mb-4 grid grid-cols-3 gap-3" data-testid="inbox-counts" aria-live="polite">
  <div class="rounded-card border border-line bg-surface px-4 py-3"><p class="text-xs text-muted">{m.au_count_unhandled()}</p><p class="text-2xl font-bold text-strong tabular-nums" data-testid="count-unhandled">{counts?.unhandled_messages ?? '–'}</p></div>
  <div class="rounded-card border border-line bg-surface px-4 py-3"><p class="text-xs text-muted">{m.au_count_new_7d()}</p><p class="text-2xl font-bold text-strong tabular-nums">{counts?.new_messages_7d.total ?? '–'}</p></div>
  <div class="rounded-card border border-line bg-surface px-4 py-3"><p class="text-xs text-muted">{m.au_count_signups_7d()}</p><p class="text-2xl font-bold text-strong tabular-nums">{counts?.signups_7d.total ?? '–'}</p></div>
</div>

<div class="mb-3 flex flex-wrap items-center gap-2">
  <div class="flex flex-wrap gap-1" role="group" aria-label={m.au_status_tabs()}>
    {#each TABS as x (x)}
      <button type="button" class="rounded-card border border-line px-3 py-1.5 text-sm font-medium hover:bg-surface-muted aria-pressed:border-ring aria-pressed:bg-surface-muted aria-pressed:text-strong" aria-pressed={tab === x} onclick={() => ((tab = x), (selected = null))} data-testid="tab-{x}">
        {tabLabel(x)}{#if x === 'new' && counts}<span class="ml-1.5 text-xs text-muted tabular-nums">({counts.unhandled_messages})</span>{/if}
      </button>
    {/each}
  </div>
  <div class="ml-auto flex flex-wrap items-center gap-2">
    <Select bind:value={site} options={siteOptions} label={m.au_filter_site()} />
    {#if tab !== 'signups'}<Select bind:value={form} options={formOptions} label={m.au_filter_form()} class="min-w-40" />{/if}
    <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={includeTest} data-testid="include-test" />{m.au_include_test()}</label>
  </div>
</div>

{#if error && !messages.length && !signups.length}
  <LoadError detail={error} onretry={() => load()} />
{:else if loading && !(tab === 'signups' ? signups.length : messages.length)}
  <div class="h-40 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
{:else if tab === 'signups'}
  {#if !signups.length}
    <Empty icon={Inbox} title={m.au_signups_empty()} hint={m.au_signups_empty_hint()} />
  {:else}
    <Table caption={m.au_signups_table()}>
      <thead><tr><th>{m.au_col_email()}</th><th>{m.au_col_site()}</th><th>{m.au_col_source()}</th><th>{m.au_col_country()}</th><th>{m.au_col_received()}</th></tr></thead>
      <tbody data-testid="signup-rows">
        {#each signups as s (s.uuid)}
          <tr>
            <td>{#if s.erased_at_utc}<span class="text-muted italic">{m.au_erased()}</span>{:else}{s.email}{/if}{#if s.is_test} <Badge tone="warn">{m.au_test()}</Badge>{/if}</td>
            <td>{s.site}</td><td>{s.utm_source ?? '—'}</td><td>{s.country ?? '—'}</td><td class="text-xs text-muted">{when(s.created_at_utc)}</td>
          </tr>
        {/each}
      </tbody>
    </Table>
  {/if}
{:else if !messages.length}
  <Empty icon={Inbox} title={t(`au_msgs_empty_${tab}`)} hint={m.au_msgs_empty_hint()} />
{:else}
  <div class="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
    <ul class="flex min-w-0 flex-col gap-1" aria-label={t(`au_status_${tab}`)} data-testid="message-list">
      {#each messages as x (x.uuid)}
        {@const who = x.erased_at_utc ? m.au_erased() : x.name || x.email || m.au_anonymous()}
        <li>
          <button type="button" class="flex w-full min-w-0 flex-col gap-0.5 rounded-card border border-line bg-surface px-3 py-2 text-left hover:bg-surface-muted aria-current:border-ring aria-current:bg-surface-muted" aria-current={selected === x.uuid ? 'true' : undefined} onclick={() => (selected = x.uuid)} data-testid="message-item" data-uuid={x.uuid}>
            <span class="flex items-center justify-between gap-2">
              <span class="truncate font-medium text-strong" title={who}>{who}</span>
              <span class="shrink-0 text-xs text-muted">{when(x.created_at_utc)}</span>
            </span>
            <span class="truncate text-sm text-muted" title={x.erased_at_utc ? undefined : snippet(x.body)}>{x.erased_at_utc ? '' : snippet(x.body)}</span>
            <span class="flex flex-wrap gap-1">{#if x.form}<Badge>{x.form}</Badge>{/if}{#if x.is_test}<Badge tone="warn">{m.au_test()}</Badge>{/if}</span>
          </button>
        </li>
      {/each}
    </ul>

    <div class="min-w-0">
      {#if current}
        {@const c = current}
        <Panel title={c.erased_at_utc ? m.au_erased() : c.name || c.email || m.au_anonymous()}>
          <div data-testid="message-detail" data-uuid={c.uuid} class="flex flex-col gap-3">
            <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt class="text-muted">{m.au_col_email()}</dt><dd data-testid="msg-email">{c.erased_at_utc ? '—' : c.email || '—'}</dd>
              <dt class="text-muted">{m.au_col_site()}</dt><dd>{c.site}{#if c.form} · {c.form}{/if}</dd>
              <dt class="text-muted">{m.au_col_received()}</dt><dd>{when(c.created_at_utc)}</dd>
              {#if c.country}<dt class="text-muted">{m.au_col_country()}</dt><dd>{c.country}</dd>{/if}
              <dt class="text-muted">{m.au_col_status()}</dt><dd><Badge>{t(`au_status_${c.status}`)}</Badge>{#if c.is_test} <Badge tone="warn">{m.au_test()}</Badge>{/if}</dd>
            </dl>
            {#if c.erased_at_utc}
              <p class="rounded-card border border-line bg-surface-muted px-3 py-2 text-sm" data-testid="msg-erased">{m.au_msg_erased_note({ when: when(c.erased_at_utc) })}</p>
            {:else}
              <div>
                <h3 class="mb-1 text-sm font-semibold text-strong">{m.au_msg_text()}</h3>
                <!-- Visitor text: shown as plain text (escaped by the template), never as HTML. -->
                <p class="rounded-card border border-line bg-surface-muted px-3 py-2 text-sm break-words whitespace-pre-wrap" data-testid="msg-body">{c.body}</p>
              </div>
              {#if Object.keys(c.fields).length}
                <div>
                  <h3 class="mb-1 text-sm font-semibold text-strong">{m.au_msg_answers()}</h3>
                  <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm" data-testid="msg-fields">
                    {#each Object.entries(c.fields) as [k, v] (k)}<dt class="text-muted">{k}</dt><dd class="break-words whitespace-pre-wrap">{fieldText(v)}</dd>{/each}
                  </dl>
                </div>
              {/if}
            {/if}
            <div class="flex flex-wrap gap-2 border-t border-line pt-3">
              {#if c.status === 'new'}
                <Button disabled={busy} onclick={() => void setStatus(c, 'read')} data-testid="mark-read"><MailOpen class="size-4" aria-hidden="true" />{m.au_mark_read()}</Button>
              {:else if c.status === 'read'}
                <Button variant="outline" disabled={busy} onclick={() => void setStatus(c, 'new')} data-testid="mark-new">{m.au_mark_new()}</Button>
              {/if}
              {#if c.status === 'archived'}
                <Button variant="outline" disabled={busy} onclick={() => void setStatus(c, 'read')} data-testid="unarchive"><Undo2 class="size-4" aria-hidden="true" />{m.au_unarchive()}</Button>
              {:else}
                <Button variant="outline" disabled={busy} onclick={() => void setStatus(c, 'archived')} data-testid="archive"><Archive class="size-4" aria-hidden="true" />{m.au_archive()}</Button>
              {/if}
            </div>
          </div>
        </Panel>
      {:else}
        <Empty icon={Inbox} title={m.au_msg_pick()} />
      {/if}
    </div>
  </div>
{/if}
{#if next}
  <div class="mt-4 flex justify-center"><Button variant="outline" disabled={more} onclick={() => load(true)} data-testid="inbox-more">{m.au_load_more()}</Button></div>
{/if}
