<script lang="ts">
  // The item editor screen: fields, blocks, SEO, checks, revisions, translations, share links, and the live preview.
  // Autosave runs while typing (at most every 10 s), when the window loses focus and before leaving.
  import { onMount, untrack } from 'svelte';
  import { beforeNavigate } from '$app/navigation';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Bot from '@lucide/svelte/icons/bot';
  import CircleHelp from '@lucide/svelte/icons/circle-help';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import Tabs from '#lib/components/ui/Tabs.svelte';
  import Textarea from '#lib/components/ui/Textarea.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import Skeleton from '#lib/components/ui/Skeleton.svelte';
  import { blockCollections } from '@tpl/core/blocks';
  import { fieldsFor, kindSpec, slugify } from '@tpl/core/kinds';
  import type { ThemeCollection, ThemeContext, ThemeItem } from '@tpl/theme';
  import { contentApi } from './content-api.ts';
  import { localToday } from './entries.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { mediaUrl } from '#lib/media-url.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import BlockList from './BlockList.svelte';
  import ChecksPanel from './ChecksPanel.svelte';
  import ConflictDialog from './ConflictDialog.svelte';
  import EditorHelp from './EditorHelp.svelte';
  import { ItemEditor } from './editor.svelte.ts';
  import FieldsForm from './FieldsForm.svelte';
  import { saveableBlocks, saveableFields } from './payload.ts';
  import PreviewFrame from './PreviewFrame.svelte';
  import PreviewLinks from './PreviewLinks.svelte';
  import PublishDiffDialog from './PublishDiffDialog.svelte';
  import { Refs } from './refs.svelte.ts';
  import RevisionsPanel from './RevisionsPanel.svelte';
  import ScheduleDialog from './ScheduleDialog.svelte';
  import SeoPanel from './SeoPanel.svelte';
  import TranslationsPanel from './TranslationsPanel.svelte';
  import { goto } from '$app/navigation';

  let { uuid, backHref }: { uuid: string; backHref: string } = $props();
  const ed = new ItemEditor(untrack(() => uuid));
  let refs = $state<Refs | null>(null);
  let tab = $state('content');
  let help = $state(false);
  let scheduling = $state(false);
  let aiDiff = $state(false);
  /** Set while the assistant diff is shown before saving a publish-at time (the API asks for the same acknowledgement). */
  let aiSchedule = $state<{ p: string | null; u: string | null } | null>(null);
  let frame = $state<HTMLIFrameElement>();
  let width = $state<'desktop' | 'mobile'>('desktop');
  const uid = $props.id();

  onMount(() => {
    void ed.load().then(() => {
      if (!ed.item) return;
      refs = new Refs(ed.item.site, ed.item.locale, ed.item.collection);
      void refs.load();
    });
    const flush = () => void ed.flush();
    const vis = () => document.visibilityState === 'hidden' && flush();
    const unload = (e: BeforeUnloadEvent) => {
      if (ed.saver.dirty) {
        flush();
        e.preventDefault();
      }
    };
    window.addEventListener('blur', flush);
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('beforeunload', unload);
    return () => {
      window.removeEventListener('blur', flush);
      document.removeEventListener('visibilitychange', vis);
      window.removeEventListener('beforeunload', unload);
      ed.saver.cancel();
    };
  });
  beforeNavigate(() => void ed.flush());

  const spec = $derived(kindSpec(ed.item?.kind ?? 'page'));
  const collection = $derived(session.data?.collections?.find((c) => c.code === ed.item?.collection) ?? null);
  const fieldSpecs = $derived(fieldsFor(ed.item?.kind ?? 'page', ed.extra));
  const edited = () => ed.edited();
  const invalid = $derived(ed.form && ed.item ? saveableFields(ed.item.kind, ed.form.fields, ed.extra).invalid : []);

  // collection_list blocks: the preview lists the published entries of each collection the body names.
  let listed = $state<Record<string, ThemeCollection>>({});
  const listedCodes = $derived(ed.form ? blockCollections(saveableBlocks(ed.form.blocks)).sort().join(',') : '');
  $effect(() => {
    const item = ed.item;
    if (!item || !listedCodes) return;
    for (const code of listedCodes.split(',')) {
      const info = session.data?.collections?.find((c) => c.code === code && c.site === item.site);
      if (!info || untrack(() => listed[code])) continue;
      void contentApi.list({ site: item.site, locale: item.locale, collection: code, status: 'published', limit: 50 }).then(
        (r) => (listed = { ...listed, [code]: { code, label: info.label, list_style: info.list_style, show_dates: info.show_dates, fields: info.fields, path_prefix: info.path_prefix, entries: r.items } }),
        () => {},
      );
    }
  });
  const host = $derived(session.data?.sites.find((s) => s.site_code === ed.item?.site)?.host ?? ed.item?.site ?? '');
  const themeItem = $derived<ThemeItem>({ kind: ed.item?.kind ?? 'page', title: ed.form?.title ?? '', summary: ed.form?.summary ?? '', path: ed.item?.path ?? '/', fields: ed.form?.fields ?? {}, blocks: ed.form ? saveableBlocks(ed.form.blocks) : [] });
  const themeCtx = $derived<ThemeContext>({
    locale: ed.item?.locale ?? 'en',
    siteName: session.data?.project_name ?? '',
    mediaUrl: (u, w) => {
      const r = refs?.mediaRow(u);
      const url = r ? mediaUrl(r, w, session.data?.media_host ?? null) : null;
      return url?.startsWith('/') ? location.origin + url : url; // the preview frame is a separate document: give it a full address
    },
    mediaAlt: (u) => refs?.mediaAlt(u) ?? '',
    snippets: Object.fromEntries((refs?.snippets ?? []).map((s) => [s.uuid, s.blocks])),
    forms: Object.fromEntries((refs?.forms ?? []).map((f) => [f.uuid, f])),
    collections: listed,
    today: localToday(),
    embeds: 'link',
    preview: true,
  });

  const canPublish = $derived(!!ed.item && (ed.item.status !== 'published' || ed.item.has_pending_draft));
  async function publish(): Promise<void> {
    if (!ed.item) return;
    if (ed.item.assistant_touched) {
      await ed.flush();
      aiSchedule = null;
      aiDiff = true;
      return;
    }
    report(await ed.publish(false), m.ed_published());
  }
  function report(err: string | null, ok: string): void {
    if (err) toasts.push(err, 'error', 8000);
    else toasts.push(ok, 'success');
  }
  async function trash(): Promise<void> {
    const err = await ed.trash();
    if (err) toasts.push(err, 'error', 8000);
    else {
      toasts.push(m.ed_trashed(), 'success');
      void goto(backHref);
    }
  }
  const stateText = $derived(
    { saved: ed.savedAt ? m.ed_saved_at({ time: new Date(ed.savedAt).toLocaleTimeString(getLocale()) }) : m.ed_saved(), dirty: m.ed_unsaved(), saving: m.ed_saving(), error: m.ed_save_failed({ detail: ed.saveError ?? '' }), paused: m.ed_save_paused() }[ed.saveState],
  );
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(getLocale()) : '');
  const tabs = [
    { value: 'content', label: m.ed_tab_content() },
    { value: 'seo', label: m.ed_tab_seo() },
    { value: 'checks', label: m.ed_tab_checks() },
    { value: 'revisions', label: m.ed_tab_revisions() },
    { value: 'translations', label: m.ed_tab_translations() },
    { value: 'share', label: m.ed_tab_share() },
  ];
</script>

<a href={backHref} class="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-strong"><ArrowLeft class="size-4" aria-hidden="true" />{m.ed_back_to_list()}</a>

{#if ed.loadError}
  <LoadError detail={ed.loadError} onretry={() => ed.load()} />
{:else if !ed.item || !ed.form || !spec}
  <Skeleton class="mb-4 h-10 w-64" /><Skeleton class="h-80 w-full" />
  <p class="sr-only" role="status">{m.loading()}</p>
{:else}
  {@const item = ed.item}
  <header class="mb-4 flex flex-wrap items-start justify-between gap-3">
    <div class="min-w-0">
      <h1 class="text-[length:var(--fs-page-title)] leading-tight font-bold break-words text-strong" data-testid="editor-title">{ed.form.title || m.ed_untitled()}</h1>
      <div class="mt-1 flex flex-wrap items-center gap-2 text-sm">
        <Badge tone={item.status === 'published' ? 'ok' : 'neutral'} data-testid="item-status">{t(`ed_status_${item.status}`)}</Badge>
        {#if item.has_pending_draft}<Badge tone="warn">{m.ed_pending()}</Badge>{/if}
        {#if item.assistant_touched}<Badge tone="warn" class="gap-1" data-testid="assistant-badge"><Bot class="size-3.5" aria-hidden="true" />{m.ed_assistant_edited()}</Badge>{/if}
        {#if item.cache_clearing}<Badge>{m.ed_cache_clearing()}</Badge>{/if}
        {#if item.publish_at}<Badge>{m.ed_publishes_at({ when: when(item.publish_at) })}</Badge>{/if}
        {#if item.unpublish_at}<Badge>{m.ed_unpublishes_at({ when: when(item.unpublish_at) })}</Badge>{/if}
        <span class="text-muted" data-testid="editor-kind">{collection ? collection.label : t(`ed_kind_${item.kind}`)} · {item.locale.toUpperCase()} · {item.path}</span>
      </div>
      <p class="mt-1 text-sm text-muted" role="status" aria-live="polite" data-testid="save-state" data-state={ed.saveState}>{stateText}</p>
    </div>
    <div class="flex flex-wrap gap-2">
      <Button variant="ghost" size="icon" onclick={() => (help = true)} aria-label={m.ed_help_title()}><CircleHelp class="size-5" aria-hidden="true" /></Button>
      <Button variant="outline" onclick={() => (scheduling = true)} disabled={ed.busy}>{m.ed_schedule()}</Button>
      {#if item.status === 'published'}<Button variant="outline" onclick={async () => report(await ed.unpublish(), m.ed_unpublished())} disabled={ed.busy} data-testid="unpublish">{m.ed_unpublish()}</Button>{/if}
      <Button variant="outline" onclick={trash} disabled={ed.busy} data-testid="trash">{m.ed_trash()}</Button>
      <Button onclick={publish} disabled={ed.busy || !canPublish} data-testid="publish">{canPublish ? m.ed_publish() : m.ed_up_to_date()}</Button>
    </div>
  </header>

  <div class="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
    <div class="min-w-0" oninput={edited}>
      <Tabs {tabs} bind:value={tab} label={m.ed_tabs()}>
        {#snippet panel(v)}
          {#if v === 'content' && ed.form && refs}
            <div class="flex flex-col gap-4">
              <div>
                <label class="text-sm font-medium text-strong" for="{uid}-title">{m.ed_f_title()} *</label>
                <Input id="{uid}-title" bind:value={ed.form.title} maxlength={300} data-testid="field-title" />
              </div>
              {#if item.kind !== 'home'}
                <div>
                  <label class="text-sm font-medium text-strong" for="{uid}-slug">{m.ed_f_slug()}</label>
                  <p class="text-xs text-muted" id="{uid}-slug-h">{m.ed_f_slug_help()}</p>
                  <div class="flex gap-2">
                    <Input id="{uid}-slug" bind:value={ed.form.slug} maxlength={100} aria-describedby="{uid}-slug-h" aria-invalid={!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(ed.form.slug)} />
                    <Button variant="outline" onclick={() => ed.form && ((ed.form.slug = slugify(ed.form.title)), edited())}>{m.ed_f_slug_from_title()}</Button>
                  </div>
                </div>
              {/if}
              <div>
                <label class="text-sm font-medium text-strong" for="{uid}-sum">{m.ed_f_summary()}</label>
                <p class="text-xs text-muted" id="{uid}-sum-h">{m.ed_f_summary_help()}</p>
                <Textarea id="{uid}-sum" bind:value={ed.form.summary} maxlength={2000} aria-describedby="{uid}-sum-h" data-testid="field-summary" />
              </div>
              <FieldsForm specs={fieldSpecs} bind:fields={ed.form.fields} {refs} {invalid} onchange={edited} />
              {#if spec.listable}
                <label class="flex items-center gap-2 text-sm text-strong"><input type="checkbox" bind:checked={ed.form.is_featured} onchange={edited} /> {m.ed_f_featured()}</label>
                <fieldset class="flex flex-col gap-1">
                  <legend class="text-sm font-medium text-strong">{m.ed_f_tags()}</legend>
                  {#if !refs.tags.length}<p class="text-xs text-muted">{m.ed_f_tags_none()}</p>{/if}
                  <div class="flex flex-wrap gap-3">
                    {#each refs.tags as tg (tg.uuid)}<label class="flex items-center gap-1 text-sm"><input type="checkbox" value={tg.uuid} bind:group={ed.form.tag_uuids} onchange={edited} /> {tg.display}</label>{/each}
                  </div>
                </fieldset>
                <fieldset class="flex flex-col gap-1">
                  <legend class="text-sm font-medium text-strong">{m.ed_f_authors()}</legend>
                  <div class="flex flex-wrap gap-3">
                    {#each refs.authors as au (au.uuid)}<label class="flex items-center gap-1 text-sm"><input type="checkbox" value={au.uuid} bind:group={ed.form.author_uuids} onchange={edited} /> {au.display_name}</label>{/each}
                  </div>
                </fieldset>
              {/if}
              <div>
                <h2 class="mb-2 text-base font-semibold text-strong">{m.ed_body()}</h2>
                <BlockList bind:blocks={ed.form.blocks} {refs} allowed={spec.blocks} onchange={edited} />
              </div>
            </div>
          {:else if v === 'seo' && ed.form && refs}
            <SeoPanel bind:form={ed.form} {spec} {refs} {host} path={item.path} onchange={edited} />
          {:else if v === 'checks' && ed.form && refs}
            <ChecksPanel checks={item.checks} form={ed.form} {refs} frameDoc={() => frame?.contentDocument ?? null} />
          {:else if v === 'revisions'}
            <RevisionsPanel uuid={item.uuid} rowVersion={item.row_version} onrevert={async (ver) => {
              const err = await ed.revert(ver);
              if (!err) toasts.push(m.ed_reverted({ v: ver }), 'success');
              return err;
            }} />
          {:else if v === 'translations'}
            <TranslationsPanel uuid={item.uuid} site={item.site} />
          {:else if v === 'share'}
            <PreviewLinks uuid={item.uuid} />
          {/if}
        {/snippet}
      </Tabs>
    </div>
    <aside class="min-w-0" aria-label={m.ed_preview()}>
      <h2 class="mb-2 text-base font-semibold text-strong">{m.ed_preview()}</h2>
      <PreviewFrame item={themeItem} ctx={themeCtx} rev={ed.rev} bind:width bind:frame />
    </aside>
  </div>

  <ScheduleDialog bind:open={scheduling} publishAt={item.publish_at} unpublishAt={item.unpublish_at} onsave={async (p, u) => {
    if (p && item.assistant_touched) {
      await ed.flush();
      aiSchedule = { p, u };
      aiDiff = true;
      return null;
    }
    const err = await ed.schedule(p, u, false);
    if (!err) toasts.push(m.ed_scheduled(), 'success');
    return err;
  }} />
  <PublishDiffDialog bind:open={aiDiff} uuid={item.uuid} confirmLabel={aiSchedule ? m.ed_ai_confirm_schedule() : m.ed_ai_confirm()} onconfirm={async () => {
    const sched = aiSchedule;
    const err = sched ? await ed.schedule(sched.p, sched.u, true) : await ed.publish(true);
    report(err, sched ? m.ed_scheduled() : m.ed_published());
    return err;
  }} />
  <ConflictDialog {ed} />
  <EditorHelp bind:open={help} />
{/if}
