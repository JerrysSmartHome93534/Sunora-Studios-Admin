<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { dndzone, type DndEvent } from 'svelte-dnd-action';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Kanban from '@lucide/svelte/icons/kanban';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Plus from '@lucide/svelte/icons/plus';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import Empty from '#lib/components/shell/Empty.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Dialog from '#lib/components/ui/Dialog.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import Select from '#lib/components/ui/Select.svelte';
  import Sheet from '#lib/components/ui/Sheet.svelte';
  import Textarea from '#lib/components/ui/Textarea.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import { beforeUuidFor, forSite, groupByStage, MAIN_STAGES, STAGE_CODES, type StageCode } from '#lib/structure/board.ts';
  import ConfirmDialog from '#lib/structure/ConfirmDialog.svelte';
  import { editorHref } from '#lib/structure/editorLink.ts';
  import { report } from '#lib/structure/errors.ts';
  import Field from '#lib/structure/Field.svelte';
  import HelpNote from '#lib/structure/HelpNote.svelte';
  import { scope } from '#lib/structure/scope.svelte.ts';
  import type { BoardCard } from '#lib/structure/types.ts';

  type Item = BoardCard & { id: string };
  const locale = getLocale();
  const stageLabel = (c: string): string => t(`sx_stage_${c}`);

  let columns = $state<Record<StageCode, Item[]>>(emptyColumns());
  let known = $state<Record<string, string>>({});
  let loading = $state(true);
  let error = $state<string | null>(null);
  let showCancelled = $state(false);
  let total = $derived(STAGE_CODES.reduce((n, c) => n + columns[c].length, 0));

  function emptyColumns(): Record<StageCode, Item[]> {
    return Object.fromEntries(STAGE_CODES.map((c) => [c, []])) as unknown as Record<StageCode, Item[]>;
  }
  const withId = (c: BoardCard): Item => ({ ...c, id: c.uuid });
  const order = (s: StageCode): string => columns[s].map((c) => c.uuid).join();
  const remember = (): void => {
    known = Object.fromEntries(STAGE_CODES.map((c) => [c, order(c)]));
  };

  async function load(): Promise<void> {
    loading = true;
    error = null;
    try {
      const r = await api.get<{ stages: { code: string; cards: BoardCard[] }[] }>('/api/board');
      const g = groupByStage(forSite(r.stages.flatMap((s) => s.cards), context.site));
      columns = Object.fromEntries(STAGE_CODES.map((c) => [c, g[c].map(withId)])) as Record<StageCode, Item[]>;
      remember();
    } catch (e) {
      if (!(e instanceof SessionEndedError)) error = e instanceof ApiError ? e.code : 'network';
    } finally {
      loading = false;
    }
  }
  onMount(() => {
    void load();
  });
  let siteKey = $state(context.site);
  $effect(() => {
    const s = context.site;
    untrack(() => {
      if (s !== siteKey) {
        siteKey = s;
        void load();
      }
    });
  });

  // --- drag and drop (mouse and keyboard: svelte-dnd-action focuses cards, Enter picks up, arrows move, Enter drops)
  const consider = (stage: StageCode, e: CustomEvent<DndEvent<Item>>): void => {
    columns[stage] = e.detail.items;
  };
  async function finalize(stage: StageCode, e: CustomEvent<DndEvent<Item>>): Promise<void> {
    columns[stage] = e.detail.items;
    const id = e.detail.info.id as string;
    const card = columns[stage].find((c) => c.uuid === id);
    if (!card) return; // the drop landed in the other column; that column handles it
    if (card.stage === stage && known[stage] === order(stage)) return;
    await moveCard(card, stage, beforeUuidFor(columns[stage], id));
  }
  async function moveCard(card: Item, stage: StageCode, before: string | null): Promise<void> {
    try {
      const r = await api.post<{ card: BoardCard }>(`/api/board/cards/${card.uuid}/move`, { row_version: card.row_version, stage_code: stage, before_uuid: before });
      const i = columns[stage].findIndex((c) => c.uuid === card.uuid);
      if (i >= 0) columns[stage][i] = withId(r.card);
      else await load();
      remember();
      if (open?.uuid === card.uuid) open = columns[stage][i] ?? open;
    } catch (err) {
      report(err);
      await load();
    }
  }

  // --- new idea
  let newOpen = $state(false);
  let nTitle = $state('');
  let nNotes = $state('');
  let nDue = $state('');
  let nBusy = $state(false);
  const toIso = (local: string): string | null => (local ? new Date(local).toISOString() : null);
  const toLocalInput = (iso: string | null): string => {
    if (!iso) return '';
    const d = new Date(iso);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  async function createIdea(): Promise<void> {
    if (!nTitle.trim()) return;
    nBusy = true;
    try {
      const r = await api.post<{ card: BoardCard }>('/api/board/cards', { title: nTitle.trim(), notes: nNotes, stage_code: 'idea', site: context.site || null, due_at: toIso(nDue) });
      columns.idea = [...columns.idea, withId(r.card)];
      remember();
      newOpen = false;
      nTitle = nNotes = nDue = '';
      toasts.push(m.sx_board_created(), 'success');
    } catch (e) {
      report(e);
    } finally {
      nBusy = false;
    }
  }

  // --- quick view
  let open = $state<Item | null>(null);
  let sheetOpen = $state(false);
  let qTitle = $state('');
  let qNotes = $state('');
  let qDue = $state('');
  let qPlatform = $state('');
  let qStage = $state<string>('idea');
  /** 'page' or a collection code: where a draft made from the card goes. */
  let qTarget = $state('');
  let linkKind = $state<string | null>(null);
  let linkCollection = $state<string | null>(null);
  let saving = $state(false);
  let delOpen = $state(false);

  function openCard(c: Item): void {
    open = c;
    qTitle = c.title;
    qNotes = c.notes;
    qDue = toLocalInput(c.due_at);
    qPlatform = c.platform ?? '';
    qStage = c.stage;
    linkKind = null;
    linkCollection = null;
    qTarget = '';
    sheetOpen = true;
    if (c.content)
      void api
        .get<{ item: { kind: string; collection: string | null } }>(`/api/content/${c.content.uuid}`)
        .then((r) => ((linkKind = r.item.kind), (linkCollection = r.item.collection)))
        .catch(() => (linkKind = null));
  }
  $effect(() => {
    if (!sheetOpen) open = null;
  });
  const replace = (c: BoardCard): void => {
    const s = (isStageCode(c.stage) ? c.stage : 'idea') as StageCode;
    const i = columns[s].findIndex((x) => x.uuid === c.uuid);
    if (i >= 0) columns[s][i] = withId(c);
    open = withId(c);
    remember();
  };
  const isStageCode = (s: string): boolean => (STAGE_CODES as readonly string[]).includes(s);

  async function saveCard(): Promise<void> {
    if (!open || !qTitle.trim()) return;
    saving = true;
    try {
      const r = await api.patch<{ card: BoardCard }>(`/api/board/cards/${open.uuid}`, { row_version: open.row_version, title: qTitle.trim(), notes: qNotes, platform_code: qPlatform.trim() || null, due_at: toIso(qDue) });
      replace(r.card);
      toasts.push(m.sx_saved(), 'success');
    } catch (e) {
      if (report(e)) await load();
    } finally {
      saving = false;
    }
  }
  async function moveFromSheet(stage: string): Promise<void> {
    if (!open || stage === open.stage || !isStageCode(stage)) return;
    const card = open;
    const from = card.stage as StageCode;
    columns[from] = columns[from].filter((c) => c.uuid !== card.uuid);
    columns[stage as StageCode] = [...columns[stage as StageCode], card];
    await moveCard(card, stage as StageCode, null);
    qStage = stage;
  }
  async function createDraft(): Promise<void> {
    if (!open) return;
    const site = open.site || scope.site;
    saving = true;
    try {
      const target = qTarget || targetOptions[0]?.value || 'page';
      const where = target === 'page' ? { kind: 'page' } : { collection: target };
      const made = await api.post<{ item: { uuid: string; title: string; status: string; kind: string; collection: string | null } }>('/api/content', { site, locale: scope.locale, ...where, title: open.title });
      const r = await api.post<{ card: BoardCard }>(`/api/board/cards/${open.uuid}/link`, { row_version: open.row_version, content_uuid: made.item.uuid });
      linkKind = made.item.kind;
      linkCollection = made.item.collection;
      replace(r.card);
      toasts.push(m.sx_board_draft_created(), 'success');
    } catch (e) {
      report(e);
    } finally {
      saving = false;
    }
  }
  async function deleteCard(): Promise<void> {
    if (!open) return;
    saving = true;
    try {
      await api.delete(`/api/board/cards/${open.uuid}?row_version=${open.row_version}`);
      const s = open.stage as StageCode;
      columns[s] = columns[s].filter((c) => c.uuid !== open!.uuid);
      remember();
      delOpen = false;
      sheetOpen = false;
      toasts.push(m.sx_board_deleted(), 'success');
    } catch (e) {
      report(e);
    } finally {
      saving = false;
    }
  }
  const dueText = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString(locale, { month: 'short', day: 'numeric' }) : '');
  const stageOptions = $derived(STAGE_CODES.map((c) => ({ value: c, label: stageLabel(c) })));
  // A draft goes into one of the card's site's collections, or is a page.
  const targetOptions = $derived([
    ...(session.data?.collections ?? []).filter((c) => c.site === (open?.site || scope.site)).map((c) => ({ value: c.code, label: c.label })),
    { value: 'page', label: t('sx_kind_page') },
  ]);
  const shown = $derived(showCancelled ? STAGE_CODES : MAIN_STAGES);
</script>

<PageHead title={t('sec_board')} lede={t('help_board')}>
  {#snippet actions()}
    <Button onclick={() => (newOpen = true)} data-testid="new-idea"><Plus class="size-4" aria-hidden="true" />{m.sx_board_new()}</Button>
  {/snippet}
</PageHead>

<HelpNote id="board">
  <p>{m.sx_board_help_1()}</p>
  <p>{m.sx_board_help_2()}</p>
</HelpNote>

{#if error && !total}
  <LoadError detail={error} onretry={() => load()} />
{:else if loading && !total}
  <div class="flex flex-nowrap gap-3 overflow-x-auto" role="status" aria-label={m.loading()}>
    {#each MAIN_STAGES as s (s)}<div class="h-64 w-64 shrink-0 animate-pulse rounded-card bg-surface-muted"></div>{/each}
  </div>
{:else}
  {#if !total}
    <div class="mb-4"><Empty icon={Kanban} title={m.sx_board_empty()} hint={m.sx_board_empty_hint()} /></div>
  {/if}
  <div class="mb-3 flex justify-end">
    <Button variant="ghost" size="sm" aria-expanded={showCancelled} onclick={() => (showCancelled = !showCancelled)} data-testid="toggle-cancelled">
      {#if showCancelled}<ChevronDown class="size-4" aria-hidden="true" />{:else}<ChevronRight class="size-4" aria-hidden="true" />{/if}
      {m.sx_board_cancelled({ count: columns.cancelled.length })}
    </Button>
  </div>
  <!-- One row, never wrapped: fixed-width columns, the board scrolls sideways when they do not fit. -->
  <div class="flex flex-nowrap gap-3 overflow-x-auto pb-2" data-testid="board">
    {#each shown as stage (stage)}
      <section class="flex w-64 shrink-0 flex-col rounded-card border border-line bg-surface-muted/50" aria-labelledby="col-{stage}" data-stage={stage}>
        <h2 id="col-{stage}" class="flex items-center justify-between px-3 pt-3 pb-2 text-sm font-semibold text-strong">
          {stageLabel(stage)}<Badge>{columns[stage].length}</Badge>
        </h2>
        <ul
          class="flex min-h-24 flex-1 flex-col gap-2 p-2"
          aria-label={stageLabel(stage)}
          data-testid="col-{stage}"
          use:dndzone={{ items: columns[stage], flipDurationMs: 120, type: 'card', dropTargetStyle: { outline: '2px solid var(--color-ring, #888)' } }}
          onconsider={(e) => consider(stage, e)}
          onfinalize={(e) => finalize(stage, e)}
        >
          {#each columns[stage] as c (c.id)}
            <!-- The whole card is the drag handle (a button inside it would swallow the mouse press); a click opens it, and the pencil is the keyboard way in. -->
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
            <li class="cursor-grab rounded-card border border-line bg-surface p-3 shadow-sm" data-card={c.uuid} data-title={c.title} onclick={() => openCard(c)}>
              <div class="flex items-start justify-between gap-1">
                <span class="text-sm font-medium text-strong">{c.title}</span>
                <button type="button" class="rounded-card p-1 text-muted hover:bg-surface-muted hover:text-strong" aria-label={m.sx_edit_named({ name: c.title })} onclick={(e) => (e.stopPropagation(), openCard(c))} data-testid="open-card"><Pencil class="size-3.5" aria-hidden="true" /></button>
              </div>
              <div class="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted">
                {#if c.due_at}<Badge>{m.sx_board_due({ date: dueText(c.due_at) })}</Badge>{/if}
                {#if c.platform}<Badge>{c.platform}</Badge>{/if}
                {#if c.content}<Badge tone="ok">{m.sx_board_has_draft()}</Badge>{/if}
              </div>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  </div>
{/if}

<Dialog bind:open={newOpen} title={m.sx_board_new()}>
  <form
    class="flex flex-col gap-3"
    onsubmit={(e) => {
      e.preventDefault();
      void createIdea();
    }}
  >
    <Field label={m.sx_board_title()} id="n-title"><Input id="n-title" bind:value={nTitle} required maxlength={300} data-testid="idea-title" /></Field>
    <Field label={m.sx_board_notes()} id="n-notes"><Textarea id="n-notes" bind:value={nNotes} maxlength={5000} /></Field>
    <Field label={m.sx_board_due_label()} id="n-due"><Input id="n-due" type="datetime-local" bind:value={nDue} /></Field>
    <div class="flex justify-end gap-2">
      <Button variant="outline" onclick={() => (newOpen = false)}>{m.sx_cancel()}</Button>
      <Button type="submit" disabled={nBusy || !nTitle.trim()} data-testid="idea-create">{m.sx_board_add()}</Button>
    </div>
  </form>
</Dialog>

<Sheet bind:open={sheetOpen} title={m.sx_board_card()} class="w-[min(94vw,26rem)]">
  {#if open}
    <div class="flex flex-col gap-3" data-testid="quick-view">
      <Field label={m.sx_board_title()} id="q-title"><Input id="q-title" bind:value={qTitle} maxlength={300} data-testid="q-title" /></Field>
      <Field label={m.sx_board_stage()} id="q-stage">
        <Select label={m.sx_board_stage()} options={stageOptions} bind:value={qStage} onchange={(v) => moveFromSheet(v)} class="w-full" />
      </Field>
      <Field label={m.sx_board_notes()} id="q-notes"><Textarea id="q-notes" bind:value={qNotes} maxlength={5000} /></Field>
      <Field label={m.sx_board_due_label()} id="q-due"><Input id="q-due" type="datetime-local" bind:value={qDue} /></Field>
      <Field label={m.sx_board_platform()} id="q-plat" help={m.sx_board_platform_help()}><Input id="q-plat" bind:value={qPlatform} maxlength={40} /></Field>
      <div class="rounded-card border border-line p-3" data-testid="linked-draft">
        <h3 class="mb-1 text-sm font-semibold text-strong">{m.sx_board_draft()}</h3>
        {#if open.content}
          <p class="text-sm text-fg">{open.content.title} <Badge>{open.content.status}</Badge></p>
          <a class="mt-1 inline-block text-sm font-medium text-accent underline" href={context.href(editorHref(linkKind, open.content.uuid, linkCollection))} data-testid="open-draft">{m.sx_board_open_draft()}</a>
        {:else}
          <p class="mb-2 text-sm text-muted">{m.sx_board_no_draft()}</p>
          <div class="flex flex-wrap items-center gap-2">
            <Select label={m.sx_board_draft_collection()} options={targetOptions} bind:value={() => qTarget || targetOptions[0]?.value || 'page', (v) => (qTarget = v)} />
            <Button variant="outline" size="sm" disabled={saving} onclick={createDraft} data-testid="create-draft">{m.sx_board_create_draft()}</Button>
          </div>
        {/if}
      </div>
      <p class="text-xs text-muted">{m.sx_board_modified({ who: open.modified_by })}</p>
      <div class="flex justify-between gap-2">
        <Button variant="danger" onclick={() => (delOpen = true)}>{m.sx_delete()}</Button>
        <Button disabled={saving || !qTitle.trim()} onclick={saveCard} data-testid="q-save">{m.sx_save()}</Button>
      </div>
    </div>
  {/if}
</Sheet>

<ConfirmDialog bind:open={delOpen} title={m.sx_board_delete_title()} confirmLabel={m.sx_delete()} danger busy={saving} onconfirm={deleteCard}>
  <p>{m.sx_board_delete_body({ title: open?.title ?? '' })}</p>
</ConfirmDialog>
