<script lang="ts">
  import { untrack } from 'svelte';
  import FileUp from '@lucide/svelte/icons/file-up';
  import Button from '#lib/components/ui/Button.svelte';
  import Dialog from '#lib/components/ui/Dialog.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import { SessionEndedError } from '#lib/api.ts';
  import { m, t } from '#lib/i18n.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import { errorText } from '#lib/structure/errors.ts';
  import Field from '#lib/structure/Field.svelte';
  import { scope } from '#lib/structure/scope.svelte.ts';
  import CropEditor from './CropEditor.svelte';
  import FocalPicker from './FocalPicker.svelte';
  import { decodeImage, documentForm, drawEdited, DOCUMENT_ACCEPT, imageForm, kindOfFile, MEDIA_DOCUMENT_MAX_BYTES, MEDIA_ORIGINAL_MAX_BYTES, ORIGINAL_ACCEPT, PipelineError, postForm, prepareImage, type FileKind } from './image-pipeline.ts';
  import { formatBytes, outputSize, type CropPreset, type Edit } from './image-plan.ts';
  import LocaleFields from './LocaleFields.svelte';
  import type { MediaEntry } from './types.ts';

  let { open = $bindable(false), onuploaded }: { open?: boolean; onuploaded: (item: MediaEntry) => void } = $props();

  type Step = 'pick' | 'edit' | 'details' | 'busy';
  let step = $state<Step>('pick');
  let file = $state<File | null>(null);
  let kind = $state<FileKind>('image');
  let bmp = $state<ImageBitmap | null>(null);
  let edit = $state<Edit>({ rotation: 0, crop: null });
  let preset = $state<CropPreset>('free');
  let focal = $state({ x: 0.5, y: 0.5 });
  let previewUrl = $state('');
  let alt = $state<Record<string, string>>({});
  let caption = $state<Record<string, string>>({});
  let credit = $state('');
  let error = $state('');
  let phase = $state<'preparing' | 'uploading'>('preparing');
  let fraction = $state(0);
  let drop = $state(false);

  const locales = $derived(scope.locales);
  const defaultLocale = $derived(session.data?.sites.find((s) => s.site_code === scope.site)?.default_locale ?? locales[0] ?? 'en');
  const altOk = $derived(kind === 'document' || !!(alt[defaultLocale] ?? '').trim());
  const size = $derived(bmp ? outputSize({ w: bmp.width, h: bmp.height }, edit) : null);

  function reset(): void {
    bmp?.close();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    step = 'pick';
    file = null;
    bmp = null;
    edit = { rotation: 0, crop: null };
    preset = 'free';
    focal = { x: 0.5, y: 0.5 };
    previewUrl = '';
    alt = {};
    caption = {};
    credit = '';
    error = '';
    fraction = 0;
    drop = false;
  }
  $effect(() => {
    if (!open) untrack(reset);
  });

  const pipeError = (e: unknown): string => {
    if (e instanceof PipelineError) return t(`au_pipe_${e.code}`, { max: formatBytes(MEDIA_ORIGINAL_MAX_BYTES) });
    return errorText(e);
  };

  async function choose(f: File | undefined): Promise<void> {
    if (!f) return;
    error = '';
    const k = kindOfFile(f);
    if (k === 'unsupported') {
      error = m.au_pipe_bad_type();
      return;
    }
    if (k === 'document' && f.size > MEDIA_DOCUMENT_MAX_BYTES) {
      error = m.au_pipe_doc_too_big({ max: formatBytes(MEDIA_DOCUMENT_MAX_BYTES) });
      return;
    }
    if (k === 'image' && f.size > MEDIA_ORIGINAL_MAX_BYTES) {
      error = m.au_pipe_too_big({ max: formatBytes(MEDIA_ORIGINAL_MAX_BYTES) });
      return;
    }
    kind = k;
    file = f;
    if (k === 'document') {
      step = 'details';
      return;
    }
    try {
      bmp = await decodeImage(f);
      edit = { rotation: 0, crop: null };
      preset = 'free';
      step = 'edit';
    } catch (e) {
      error = pipeError(e);
      file = null;
    }
  }

  async function toDetails(): Promise<void> {
    if (!bmp) return;
    error = '';
    try {
      const s = outputSize({ w: bmp.width, h: bmp.height }, edit);
      const k = Math.min(1, 900 / s.w);
      const canvas = drawEdited(bmp, edit.rotation, edit.crop, s.w * k, s.h * k);
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(blob);
      step = 'details';
    } catch (e) {
      error = pipeError(e);
    }
  }

  async function send(): Promise<void> {
    if (!file || !altOk) return;
    error = '';
    step = 'busy';
    fraction = 0;
    try {
      const text = { caption: nonEmpty(caption), credit: credit.trim() };
      let form: FormData;
      if (kind === 'document') form = documentForm(file, text);
      else {
        phase = 'preparing';
        const prepared = await prepareImage(file, edit, focal, (d, t) => (fraction = d / t));
        form = imageForm(prepared, { alt: nonEmpty(alt), ...text }, focal);
      }
      phase = 'uploading';
      fraction = 0;
      const r = await postForm<{ item: MediaEntry }>('/api/media', form, (f) => (fraction = f));
      toasts.push(m.au_uploaded(), 'success');
      open = false;
      onuploaded(r.item);
    } catch (e) {
      if (e instanceof SessionEndedError) return;
      error = pipeError(e);
      step = 'details';
    }
  }
  const nonEmpty = (v: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(v).filter(([, t]) => t.trim() !== '').map(([k, t]) => [k, t.trim()]));

  /** Drag-and-drop onto the pick area (attached as listeners so the markup stays a plain label). */
  function dropzone(node: HTMLElement) {
    const over = (e: DragEvent) => (e.preventDefault(), (drop = true));
    const leave = () => (drop = false);
    const dropped = (e: DragEvent) => (e.preventDefault(), (drop = false), void choose(e.dataTransfer?.files[0]));
    node.addEventListener('dragover', over);
    node.addEventListener('dragleave', leave);
    node.addEventListener('drop', dropped);
    return { destroy: () => (node.removeEventListener('dragover', over), node.removeEventListener('dragleave', leave), node.removeEventListener('drop', dropped)) };
  }
</script>

<Dialog bind:open title={m.au_upload_title()} description={step === 'pick' ? m.au_upload_hint() : undefined} class="w-[min(94vw,46rem)]!">
  <div class="flex flex-col gap-4" data-testid="upload-dialog" data-step={step}>
    {#if step === 'pick'}
      <label use:dropzone class="flex cursor-pointer flex-col items-center gap-2 rounded-card border-2 border-dashed px-6 py-12 text-center focus-within:outline-2 focus-within:outline-ring {drop ? 'border-ring bg-surface-muted' : 'border-line'}">
        <FileUp class="size-8 text-muted" aria-hidden="true" />
        <span class="font-medium text-strong">{m.au_pick_file()}</span>
        <span class="text-sm text-muted">{m.au_pick_limits({ img: formatBytes(MEDIA_ORIGINAL_MAX_BYTES), doc: formatBytes(MEDIA_DOCUMENT_MAX_BYTES) })}</span>
        <input type="file" class="sr-only" accept="{ORIGINAL_ACCEPT},{DOCUMENT_ACCEPT}" data-testid="upload-input" onchange={(e) => void choose(e.currentTarget.files?.[0])} />
      </label>
    {:else if step === 'edit' && bmp}
      <p class="text-sm text-muted">{m.au_edit_intro({ w: bmp.width, h: bmp.height })}</p>
      <CropEditor {bmp} bind:edit bind:preset />
      <div class="flex justify-between gap-2">
        <Button variant="outline" onclick={reset}>{m.au_back()}</Button>
        <Button onclick={() => void toDetails()} data-testid="upload-next">{m.au_next()}</Button>
      </div>
    {:else if step === 'details' && file}
      <div class="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div class="flex min-w-0 flex-col gap-2">
          <p class="truncate text-sm font-medium text-strong" title={file.name}>{file.name}</p>
          {#if kind === 'image' && previewUrl}
            <p class="text-xs text-muted">{m.au_focal_help()}</p>
            <FocalPicker src={previewUrl} bind:x={focal.x} bind:y={focal.y} />
            {#if size}<p class="text-xs text-muted" data-testid="result-size">{m.au_crop_result({ w: size.w, h: size.h })} · {m.au_variants_note()}</p>{/if}
          {:else}
            <p class="text-sm text-muted">{formatBytes(file.size)} · {m.au_doc_note()}</p>
          {/if}
        </div>
        <div class="flex min-w-0 flex-col gap-3">
          {#if kind === 'image'}
            <LocaleFields label={m.au_alt()} id="up-alt" bind:values={alt} {locales} required={defaultLocale} help={m.au_alt_help()} />
          {/if}
          <LocaleFields label={m.au_caption()} id="up-caption" bind:values={caption} {locales} multiline max={1000} />
          <Field label={m.au_credit()} id="up-credit"><Input id="up-credit" bind:value={credit} maxlength={200} data-testid="up-credit" /></Field>
        </div>
      </div>
      {#if !altOk}<p class="text-xs text-muted" data-testid="alt-needed">{m.au_alt_needed({ locale: defaultLocale.toUpperCase() })}</p>{/if}
      <div class="flex justify-between gap-2">
        <Button variant="outline" onclick={() => (kind === 'image' ? (step = 'edit') : reset())}>{m.au_back()}</Button>
        <Button disabled={!altOk} onclick={() => void send()} data-testid="upload-save">{m.au_upload_btn()}</Button>
      </div>
    {:else if step === 'busy'}
      <div class="flex flex-col gap-2 py-6" role="status" data-testid="upload-progress">
        <p class="text-sm font-medium text-strong">{phase === 'preparing' ? m.au_progress_prepare() : m.au_progress_upload()}</p>
        <progress class="h-2 w-full" max="1" value={fraction} aria-label={phase === 'preparing' ? m.au_progress_prepare() : m.au_progress_upload()}></progress>
        <p class="text-xs text-muted">{Math.round(fraction * 100)}%</p>
      </div>
    {/if}
    {#if error}<p role="alert" class="text-sm text-danger-text" data-testid="upload-error">{error}</p>{/if}
  </div>
</Dialog>
