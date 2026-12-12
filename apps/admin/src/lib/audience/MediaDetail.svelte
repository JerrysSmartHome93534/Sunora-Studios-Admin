<script lang="ts">
  import { untrack } from 'svelte';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import Badge from '#lib/components/ui/Badge.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Dialog from '#lib/components/ui/Dialog.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { getLocale, m, t } from '#lib/i18n.ts';
  import { mediaUrl } from '#lib/media-url.ts';
  import { context } from '#lib/stores/context.svelte.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import { editorHref } from '#lib/structure/editorLink.ts';
  import { errorText, report } from '#lib/structure/errors.ts';
  import Field from '#lib/structure/Field.svelte';
  import { scope } from '#lib/structure/scope.svelte.ts';
  import FocalPicker from './FocalPicker.svelte';
  import { documentForm, imageForm, MEDIA_DOCUMENT_MAX_BYTES, MEDIA_ORIGINAL_MAX_BYTES, ORIGINAL_ACCEPT, DOCUMENT_ACCEPT, PipelineError, postForm, prepareImage } from './image-pipeline.ts';
  import { formatBytes } from './image-plan.ts';
  import LocaleFields from './LocaleFields.svelte';
  import MediaThumb from './MediaThumb.svelte';
  import type { MediaEntry, MediaVersion, UsagePage } from './types.ts';

  /** One media item: text, focal point, where it is used, replace and trash. `uuid` null = closed. */
  let { uuid = $bindable<string | null>(null), onchanged }: { uuid?: string | null; onchanged: () => void } = $props();
  let open = $state(false);
  let item = $state<MediaEntry | null>(null);
  let versions = $state<MediaVersion[]>([]);
  let pages = $state<UsagePage[]>([]);
  let error = $state('');
  let loading = $state(false);
  let busy = $state(false);
  let alt = $state<Record<string, string>>({});
  let caption = $state<Record<string, string>>({});
  let credit = $state('');
  let focal = $state({ x: 0.5, y: 0.5 });
  let blocked = $state<UsagePage[] | null>(null);
  let replacing = $state(false);
  let fraction = $state(0);
  const locale = getLocale();

  const trim = (v: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(v).filter(([, t]) => t.trim() !== '').map(([k, t]) => [k, t.trim()]).sort());

  const locales = $derived(scope.locales);
  const defaultLocale = $derived(session.data?.sites.find((s) => s.site_code === scope.site)?.default_locale ?? locales[0] ?? 'en');
  const trashed = $derived(!!item?.deleted_at_utc);
  const dirty = $derived(
    !!item &&
      (JSON.stringify(trim(alt)) !== JSON.stringify(trim(item.alt)) || JSON.stringify(trim(caption)) !== JSON.stringify(trim(item.caption)) || credit !== item.credit || focal.x !== item.focal_x || focal.y !== item.focal_y),
  );
  const altOk = $derived(item?.kind === 'document' || !!(alt[defaultLocale] ?? '').trim());

  function fill(i: MediaEntry): void {
    item = i;
    alt = { ...i.alt };
    caption = { ...i.caption };
    credit = i.credit;
    focal = { x: i.focal_x, y: i.focal_y };
  }
  async function load(id: string): Promise<void> {
    loading = true;
    error = '';
    try {
      const [d, u] = await Promise.all([api.get<{ item: MediaEntry; versions: MediaVersion[] }>(`/api/media/${id}`), api.get<{ pages: UsagePage[] }>(`/api/media/${id}/usage`)]);
      fill(d.item);
      versions = d.versions;
      pages = u.pages;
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
        blocked = null;
        item = null;
        open = true;
        void load(id);
      } else open = false;
    });
  });
  $effect(() => {
    if (!open && uuid) uuid = null;
  });

  async function save(): Promise<void> {
    if (!item || !dirty || !altOk) return;
    busy = true;
    try {
      const body: Record<string, unknown> = { row_version: item.row_version, caption: trim(caption), credit: credit.trim(), focal_x: focal.x, focal_y: focal.y };
      if (item.kind === 'image') body.alt = trim(alt);
      const r = await api.patch<{ item: MediaEntry }>(`/api/media/${item.media_uuid}`, body);
      fill(r.item);
      toasts.push(m.au_saved(), 'success');
      onchanged();
    } catch (e) {
      if (report(e) && uuid) await load(uuid);
    } finally {
      busy = false;
    }
  }

  async function trash(restore: boolean): Promise<void> {
    if (!item) return;
    busy = true;
    blocked = null;
    try {
      const r = await api.post<{ item: MediaEntry }>(`/api/media/${item.media_uuid}/${restore ? 'restore' : 'trash'}`, { row_version: item.row_version });
      toasts.push(restore ? m.au_restored() : m.au_trashed(), 'success');
      fill(r.item);
      onchanged();
      if (!restore) open = false;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'in_use') blocked = (e.body as { pages?: UsagePage[] } | null)?.pages ?? pages;
      else if (report(e) && uuid) await load(uuid);
    } finally {
      busy = false;
    }
  }

  async function replace(f: File | undefined): Promise<void> {
    if (!f || !item) return;
    error = '';
    replacing = true;
    fraction = 0;
    try {
      let form: FormData;
      if (item.kind === 'document') {
        if (f.size > MEDIA_DOCUMENT_MAX_BYTES) throw new PipelineError('too_big');
        form = documentForm(f, null, item.row_version);
      } else {
        const p = await prepareImage(f, { rotation: 0, crop: null }, { x: item.focal_x, y: item.focal_y }, (d, t) => (fraction = (d / t) * 0.5));
        form = imageForm(p, null, focal, item.row_version);
      }
      const r = await postForm<{ item: MediaEntry }>(`/api/media/${item.media_uuid}/replace`, form, (x) => (fraction = 0.5 + x / 2));
      fill(r.item);
      toasts.push(m.au_replaced(), 'success');
      onchanged();
      if (uuid) await load(uuid);
    } catch (e) {
      if (e instanceof SessionEndedError) return;
      error = e instanceof PipelineError ? t(`au_pipe_${e.code}`, { max: formatBytes(item.kind === 'document' ? MEDIA_DOCUMENT_MAX_BYTES : MEDIA_ORIGINAL_MAX_BYTES) }) : errorText(e);
    } finally {
      replacing = false;
    }
  }
  const when = (iso: string): string => new Date(iso).toLocaleString(locale);
  const originalHref = $derived(item ? mediaUrl(item, 'original', session.data?.media_host ?? null) : null);
  const docHref = $derived(item?.kind === 'document' ? mediaUrl(item, 'file', session.data?.media_host ?? null) : null);
</script>

<Dialog bind:open title={item ? item.original_filename : m.au_detail_title()} class="w-[min(94vw,56rem)]!">
  <div class="flex flex-col gap-4" data-testid="media-detail" data-media={item?.media_uuid}>
    {#if loading && !item}
      <div class="h-40 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
    {:else if error && !item}
      <p role="alert" class="text-danger-text">{error}</p>
    {:else if item}
      <div class="grid gap-5 md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <div class="flex min-w-0 flex-col gap-3">
          {#if item.kind === 'image'}
            <div class="aspect-square overflow-hidden rounded-card border border-line bg-surface-muted"><MediaThumb {item} alt={alt[locale] || alt[defaultLocale] || ''} width={1280} class="object-contain" /></div>
          {:else}
            <div class="aspect-video overflow-hidden rounded-card border border-line"><MediaThumb {item} /></div>
          {/if}
          <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm" data-testid="media-facts">
            <dt class="text-muted">{m.au_f_type()}</dt><dd>{item.mime_type}</dd>
            <dt class="text-muted">{m.au_f_size()}</dt><dd>{formatBytes(item.size_bytes)}</dd>
            {#if item.width_px}<dt class="text-muted">{m.au_f_dimensions()}</dt><dd>{item.width_px} × {item.height_px}</dd>{/if}
            <dt class="text-muted">{m.au_f_version()}</dt><dd data-testid="media-version">v{item.current_version}</dd>
            <dt class="text-muted">{m.au_f_added()}</dt><dd>{when(item.created_at_utc)}</dd>
          </dl>
          <div class="flex flex-wrap gap-2">
            {#if originalHref}<a class="text-sm text-accent underline" href={originalHref} target="_blank" rel="noopener" data-testid="open-original">{m.au_open_original()}</a>{/if}
            {#if docHref}<a class="text-sm text-accent underline" href={docHref} target="_blank" rel="noopener" data-testid="open-file">{m.au_open_file()}</a>{/if}
          </div>
        </div>

        <div class="flex min-w-0 flex-col gap-4">
          {#if trashed}<p class="rounded-card border border-line bg-surface-muted px-3 py-2 text-sm" role="status">{m.au_in_trash()}</p>{/if}
          <form
            class="flex flex-col gap-3"
            onsubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {#if item.kind === 'image'}
              <LocaleFields label={m.au_alt()} id="d-alt" bind:values={alt} {locales} required={defaultLocale} help={m.au_alt_help()} />
            {/if}
            <LocaleFields label={m.au_caption()} id="d-caption" bind:values={caption} {locales} multiline />
            <Field label={m.au_credit()} id="d-credit"><Input id="d-credit" bind:value={credit} maxlength={200} data-testid="d-credit" /></Field>
            {#if item.kind === 'image' && !trashed}
              <div class="flex flex-col gap-1">
                <span class="text-sm font-medium text-strong">{m.au_focal()}</span>
                <p class="text-xs text-muted">{m.au_focal_saved_note()}</p>
                <FocalPicker src={mediaUrl(item, 640, session.data?.media_host ?? null) ?? ''} bind:x={focal.x} bind:y={focal.y} />
              </div>
            {/if}
            {#if !altOk}<p class="text-xs text-danger-text" role="alert">{m.au_alt_needed({ locale: defaultLocale.toUpperCase() })}</p>{/if}
            <div class="flex justify-end"><Button type="submit" disabled={busy || !dirty || !altOk} data-testid="d-save">{m.au_save()}</Button></div>
          </form>

          <section class="flex flex-col gap-2" aria-labelledby="d-used">
            <h3 id="d-used" class="text-sm font-semibold text-strong">{m.au_used_title()}</h3>
            {#if !pages.length}
              <p class="text-sm text-muted" data-testid="used-none">{m.au_used_none()}</p>
            {:else}
              <ul class="flex flex-col gap-1 text-sm" data-testid="used-list">
                {#each pages as p (p.uuid)}
                  <li><a class="text-accent underline" href={context.href(editorHref(p.kind, p.uuid, p.collection))} data-testid="used-link">{p.title}</a> <span class="text-xs text-muted">{p.path} · {p.locale.toUpperCase()} · v{p.version_number}</span></li>
                {/each}
              </ul>
            {/if}
          </section>

          {#if !trashed}
            <section class="flex flex-col gap-2" aria-labelledby="d-replace">
              <h3 id="d-replace" class="text-sm font-semibold text-strong">{m.au_replace_title()}</h3>
              <p class="text-sm text-muted">{m.au_replace_help()}</p>
              <div class="flex flex-wrap items-center gap-3">
                <label class="inline-flex h-9 cursor-pointer items-center gap-2 rounded-card border border-line bg-surface px-4 text-sm font-medium hover:bg-surface-muted focus-within:outline-2 focus-within:outline-ring {replacing ? 'pointer-events-none opacity-[var(--disabled-opacity)]' : ''}">
                  <RefreshCw class="size-4" aria-hidden="true" />{m.au_replace_btn()}
                  <input type="file" class="sr-only" accept={item.kind === 'image' ? ORIGINAL_ACCEPT : DOCUMENT_ACCEPT} disabled={replacing} data-testid="replace-input" onchange={(e) => (void replace(e.currentTarget.files?.[0]), (e.currentTarget.value = ''))} />
                </label>
                {#if replacing}<progress class="h-2 w-40" max="1" value={fraction} aria-label={m.au_progress_upload()}></progress>{/if}
              </div>
            </section>
          {/if}

          {#if versions.length > 1}
            <section class="flex flex-col gap-1" aria-labelledby="d-versions">
              <h3 id="d-versions" class="text-sm font-semibold text-strong">{m.au_versions()}</h3>
              <ul class="flex flex-col gap-1 text-sm" data-testid="versions">
                {#each versions as v (v.version_number)}
                  <li class="flex flex-wrap items-center gap-2">v{v.version_number} <span class="text-xs text-muted">{when(v.created_at_utc)} · {formatBytes(v.size_bytes)}</span>
                    {#if v.version_number === item.current_version}<Badge tone="ok">{m.au_version_current()}</Badge>{:else if v.removed_at_utc}<Badge>{m.au_version_removed()}</Badge>{:else}<Badge tone="neutral">{m.au_version_kept()}</Badge>{/if}
                  </li>
                {/each}
              </ul>
            </section>
          {/if}

          {#if blocked}
            <div class="rounded-card border border-danger-text px-3 py-2 text-sm" role="alert" data-testid="in-use">
              <p class="font-medium text-danger-text">{m.au_in_use({ n: blocked.length })}</p>
              <ul class="mt-1 list-inside list-disc">
                {#each blocked as p (p.uuid)}<li><a class="text-accent underline" href={context.href(editorHref(p.kind, p.uuid, p.collection))}>{p.title}</a> <span class="text-xs text-muted">{p.path}</span></li>{/each}
              </ul>
            </div>
          {/if}
          <div class="flex flex-wrap justify-between gap-2 border-t border-line pt-3">
            {#if trashed}
              <Button variant="outline" disabled={busy} onclick={() => void trash(true)} data-testid="restore"><Undo2 class="size-4" aria-hidden="true" />{m.au_restore()}</Button>
            {:else}
              <Button variant="danger" disabled={busy} onclick={() => void trash(false)} data-testid="trash"><Trash2 class="size-4" aria-hidden="true" />{m.au_trash()}</Button>
            {/if}
          </div>
          {#if error}<p role="alert" class="text-sm text-danger-text" data-testid="detail-error">{error}</p>{/if}
        </div>
      </div>
    {/if}
  </div>
</Dialog>
