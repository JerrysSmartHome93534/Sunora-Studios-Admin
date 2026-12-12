<script lang="ts">
  import { untrack } from 'svelte';
  import CalendarDays from '@lucide/svelte/icons/calendar-days';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Dialog from '#lib/components/ui/Dialog.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import { addDays, addMonths, bucketEvents, dayKeyOf, eventsFromCards, eventsFromContent, isDayKey, localTimeZone, monthGrid, monthOf, moveToDay, timeOf, weekOf, type CalEvent, type DayKey } from '#lib/structure/calendar.ts';
  import { forSite } from '#lib/structure/board.ts';
  import ConfirmDialog from '#lib/structure/ConfirmDialog.svelte';
  import { editorHref } from '#lib/structure/editorLink.ts';
  import { report } from '#lib/structure/errors.ts';
  import Field from '#lib/structure/Field.svelte';
  import HelpNote from '#lib/structure/HelpNote.svelte';
  import type { BoardCard, ContentSummary } from '#lib/structure/types.ts';

  const locale = getLocale();
  const tz = localTimeZone();
  const WEEK_START = 1;
  const today = dayKeyOf(new Date().toISOString(), tz);

  let view = $state<'month' | 'week'>('month');
  let anchor = $state<DayKey>(today);
  let events = $state<CalEvent[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);

  const byDay = $derived(bucketEvents(events, tz));
  const grid = $derived(view === 'month' ? monthGrid(Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7)), WEEK_START) : [weekOf(anchor, WEEK_START)]);
  const dayName = (k: DayKey, o: Intl.DateTimeFormatOptions): string => new Date(`${k}T12:00:00Z`).toLocaleDateString(locale, { ...o, timeZone: 'UTC' });
  const heading = $derived(view === 'month' ? dayName(anchor, { month: 'long', year: 'numeric' }) : `${dayName(grid[0]![0]!, { month: 'short', day: 'numeric' })} – ${dayName(grid[0]![6]!, { month: 'short', day: 'numeric', year: 'numeric' })}`);
  const weekdays = $derived(grid[0]!.map((k) => dayName(k, { weekday: 'short' })));

  async function load(): Promise<void> {
    loading = true;
    error = null;
    try {
      const items: ContentSummary[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 5; page++) {
        const r: { items: ContentSummary[]; next_cursor: string | null } = await api.get('/api/content', { status: 'scheduled', site: context.site, locale: context.locale, limit: 200, cursor });
        items.push(...r.items);
        cursor = r.next_cursor;
        if (!cursor) break;
      }
      const board = await api.get<{ stages: { cards: BoardCard[] }[] }>('/api/board');
      events = [...eventsFromContent(items), ...eventsFromCards(forSite(board.stages.flatMap((s) => s.cards), context.site))];
    } catch (e) {
      if (!(e instanceof SessionEndedError)) error = e instanceof ApiError ? e.code : 'network';
    } finally {
      loading = false;
    }
  }
  let key = $state('');
  $effect(() => {
    const k = `${context.site}|${context.locale}`;
    untrack(() => {
      if (k !== key) {
        key = k;
        void load();
      }
    });
  });

  const step = (n: number): void => {
    anchor = view === 'month' ? `${addMonths(monthOf(anchor), n)}-01` : addDays(anchor, 7 * n);
  };
  const goToday = (): void => {
    anchor = today;
  };
  const kindLabel = (k: string): string => t(`sx_cal_${k}`);

  // --- reschedule (drag a chip to a day, or use its Reschedule button), always with a confirmation
  let dragId = $state<string | null>(null);
  let overDay = $state<DayKey | null>(null);
  let pending = $state<{ ev: CalEvent; to: DayKey } | null>(null);
  let confirmOpen = $state(false);
  let pickEv = $state<CalEvent | null>(null);
  let pickDate = $state('');
  let busy = $state(false);

  function ask(ev: CalEvent, to: DayKey): void {
    if (dayKeyOf(ev.at, tz) === to) return;
    // publish and unpublish times must be in the future (the Worker says so too); a due date may be any day
    if (ev.kind !== 'due' && Date.parse(moveToDay(ev.at, to, tz)) <= Date.now()) {
      toasts.push(m.sx_err_schedule_in_past(), 'error', 8000);
      return;
    }
    pending = { ev, to };
    confirmOpen = true;
  }
  function drop(day: DayKey): void {
    const ev = events.find((e) => e.id === dragId);
    dragId = null;
    overDay = null;
    if (ev) ask(ev, day);
  }
  $effect(() => {
    if (!confirmOpen) pending = null;
  });
  async function confirmMove(): Promise<void> {
    if (!pending) return;
    const { ev, to } = pending;
    const at = moveToDay(ev.at, to, tz);
    busy = true;
    try {
      if (ev.source === 'card') await api.patch(`/api/board/cards/${ev.uuid}`, { row_version: ev.row_version, due_at: at });
      else await api.post(`/api/content/${ev.uuid}/schedule`, { row_version: ev.row_version, [ev.kind === 'publish' ? 'publish_at' : 'unpublish_at']: at });
      toasts.push(m.sx_cal_moved(), 'success');
      confirmOpen = false;
      await load();
    } catch (e) {
      report(e);
      confirmOpen = false;
      await load();
    } finally {
      busy = false;
    }
  }
  let pickShow = $state(false);
  function startPick(ev: CalEvent): void {
    pickEv = ev;
    pickDate = dayKeyOf(ev.at, tz);
    pickShow = true;
  }
  function applyPick(): void {
    const ev = pickEv;
    pickShow = false;
    if (ev && isDayKey(pickDate)) ask(ev, pickDate);
  }
  const fmtDay = (k: DayKey): string => dayName(k, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
</script>

<PageHead title={t('sec_calendar')} lede={t('help_calendar')} />

<HelpNote id="calendar">
  <p>{m.sx_cal_help_1()}</p>
  <p>{m.sx_cal_help_2({ tz })}</p>
</HelpNote>

<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
  <div class="flex items-center gap-1">
    <Button variant="outline" size="icon" aria-label={m.sx_cal_prev()} onclick={() => step(-1)} data-testid="cal-prev"><ChevronLeft class="size-4" aria-hidden="true" /></Button>
    <Button variant="outline" size="icon" aria-label={m.sx_cal_next()} onclick={() => step(1)} data-testid="cal-next"><ChevronRight class="size-4" aria-hidden="true" /></Button>
    <Button variant="outline" onclick={goToday} data-testid="cal-today">{m.sx_cal_today()}</Button>
    <h2 class="ml-2 text-lg font-semibold text-strong" aria-live="polite" data-testid="cal-heading">{heading}</h2>
  </div>
  <div class="flex gap-1" role="group" aria-label={m.sx_cal_view()}>
    <Button variant={view === 'month' ? 'default' : 'outline'} size="sm" aria-pressed={view === 'month'} onclick={() => (view = 'month')} data-testid="cal-month">{m.sx_cal_month()}</Button>
    <Button variant={view === 'week' ? 'default' : 'outline'} size="sm" aria-pressed={view === 'week'} onclick={() => (view = 'week')} data-testid="cal-week">{m.sx_cal_week()}</Button>
  </div>
</div>

{#if error && !events.length}
  <LoadError detail={error} onretry={() => load()} />
{:else if loading && !events.length}
  <div class="h-96 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
{:else}
  {#if !events.length}
    <p class="mb-3 flex items-center gap-2 rounded-card border border-dashed border-line bg-surface px-4 py-3 text-muted" data-testid="cal-empty"><CalendarDays class="size-5" aria-hidden="true" />{m.sx_cal_empty()}</p>
  {/if}
  <div class="relative overflow-x-auto">
    <div class="min-w-[44rem]" role="grid" aria-label={heading} data-testid="cal-grid">
      <div class="grid grid-cols-7 border-b border-line text-xs font-semibold text-muted" role="row">
        {#each weekdays as w (w)}<div class="px-2 py-1" role="columnheader">{w}</div>{/each}
      </div>
      {#each grid as week (week[0])}
        <div class="grid grid-cols-7" role="row">
          {#each week as day (day)}
            {@const list = byDay.get(day) ?? []}
            <div
              role="gridcell"
              tabindex="-1"
              aria-label={fmtDay(day)}
              data-day={day}
              class="min-h-24 border-b border-l border-line p-1 first:border-l-0 {view === 'week' ? 'min-h-72' : ''} {view === 'month' && monthOf(day) !== monthOf(anchor) ? 'bg-surface-muted/50' : ''} {overDay === day ? 'bg-accent/10' : ''}"
              ondragover={(e) => {
                if (dragId) {
                  e.preventDefault();
                  overDay = day;
                }
              }}
              ondragleave={() => (overDay = overDay === day ? null : overDay)}
              ondrop={(e) => {
                e.preventDefault();
                drop(day);
              }}
            >
              <div class="mb-1 text-xs {day === today ? 'inline-block rounded-pill bg-accent px-1.5 font-bold text-on-accent' : 'text-muted'}">{Number(day.slice(8))}</div>
              <ul class="flex flex-col gap-1">
                {#each list as ev (ev.id)}
                  <li
                    draggable="true"
                    ondragstart={(e) => {
                      dragId = ev.id;
                      e.dataTransfer?.setData('text/plain', ev.id);
                    }}
                    ondragend={() => {
                      dragId = null;
                      overDay = null;
                    }}
                    class="cursor-grab rounded-card border border-line bg-surface px-1.5 py-1 text-xs"
                    data-event={ev.id}
                    data-kind={ev.kind}
                  >
                    <div class="flex items-center gap-1"><Badge tone={ev.kind === 'unpublish' ? 'warn' : ev.kind === 'due' ? 'neutral' : 'ok'}>{kindLabel(ev.kind)}</Badge><span class="text-muted">{timeOf(ev.at, tz)}</span></div>
                    <div class="mt-0.5 truncate font-medium text-strong" title={ev.title}>{ev.title}</div>
                    <div class="mt-0.5 flex flex-wrap gap-x-2">
                      <button type="button" class="text-accent underline" onclick={() => startPick(ev)} data-testid="reschedule">{m.sx_cal_reschedule()}</button>
                      {#if ev.source === 'content'}<a class="text-accent underline" href={context.href(editorHref(ev.contentKind, ev.uuid, ev.collection))}>{m.sx_cal_open()}</a>{:else}<a class="text-accent underline" href={context.href('/board')}>{m.sx_cal_open()}</a>{/if}
                    </div>
                  </li>
                {/each}
              </ul>
            </div>
          {/each}
        </div>
      {/each}
    </div>
  </div>
{/if}

<ConfirmDialog bind:open={confirmOpen} title={m.sx_cal_confirm_title()} confirmLabel={m.sx_cal_confirm()} {busy} onconfirm={confirmMove}>
  {#if pending}
    <p data-testid="cal-confirm-text">{m.sx_cal_confirm_body({ what: kindLabel(pending.ev.kind), title: pending.ev.title, from: fmtDay(dayKeyOf(pending.ev.at, tz)), to: fmtDay(pending.to), time: timeOf(pending.ev.at, tz) })}</p>
    {#if pending.ev.assistant && pending.ev.kind === 'publish'}<p class="mt-2 text-sm text-muted">{m.sx_cal_assistant_note()}</p>{/if}
  {/if}
</ConfirmDialog>

<Dialog bind:open={pickShow} title={m.sx_cal_reschedule()}>
  <div class="flex flex-col gap-4">
    <Field label={m.sx_cal_new_day()} id="pick-day"><Input id="pick-day" type="date" bind:value={pickDate} data-testid="pick-day" /></Field>
    <div class="flex justify-end gap-2">
      <Button variant="outline" onclick={() => (pickShow = false)}>{m.sx_cancel()}</Button>
      <Button onclick={applyPick} data-testid="pick-apply">{m.sx_cal_continue()}</Button>
    </div>
  </div>
</Dialog>
