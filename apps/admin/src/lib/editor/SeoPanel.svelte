<script lang="ts">
  // SEO fields with length meters, canonical, share image, noindex, a share-card preview and the JSON-LD type from the kind.
  import Input from '#lib/components/ui/Input.svelte';
  import Textarea from '#lib/components/ui/Textarea.svelte';
  import type { KindSpec } from '@tpl/core/kinds';
  import { m } from '#lib/i18n.ts';
  import MediaPicker from './MediaPicker.svelte';
  import type { Refs } from './refs.svelte.ts';
  import { canonicalOk, descriptionMeter, titleMeter, type LengthMeter } from './seo-rules.ts';
  import type { ItemData } from './types.ts';

  let { form = $bindable(), spec, refs, host, path, onchange }: { form: ItemData; spec: KindSpec; refs: Refs; host: string; path: string; onchange: () => void } = $props();
  const uid = $props.id();
  const tm = $derived(titleMeter(form.seo_title, form.title));
  const dm = $derived(descriptionMeter(form.seo_description, form.summary));
  const shown = $derived({ title: form.seo_title || form.title, desc: form.seo_description || form.summary, img: form.share_media_uuid || (typeof form.fields.cover_media === 'string' ? form.fields.cover_media : '') });
  const stateText = (x: LengthMeter) => ({ empty: m.ed_seo_empty(), short: m.ed_seo_short({ min: x.min }), ok: m.ed_seo_ok(), long: m.ed_seo_long({ max: x.max }) })[x.state];
</script>

{#snippet meter(x: LengthMeter, id: string)}
  <div class="mt-1 flex items-center gap-2" id={id} data-testid={id.endsWith('tm') ? 'seo-title-meter' : 'seo-desc-meter'} data-state={x.state}>
    <div class="h-1.5 flex-1 rounded-pill bg-surface-muted" aria-hidden="true"><div class="h-full rounded-pill {x.state === 'ok' ? 'bg-ok' : 'bg-warn'}" style:width="{x.pct}%"></div></div>
    <span class="text-xs {x.state === 'ok' ? 'text-muted' : 'text-warn'}">{x.length} / {x.max} · {stateText(x)}</span>
  </div>
{/snippet}

<div class="flex flex-col gap-4">
  {#if spec.seo.title}
    <div>
      <label class="text-sm font-medium text-strong" for="{uid}-t">{m.ed_seo_title()}</label>
      <p class="text-xs text-muted">{m.ed_seo_title_help()}</p>
      <Input id="{uid}-t" bind:value={form.seo_title} maxlength={300} placeholder={form.title} aria-describedby="{uid}-tm" />
      {@render meter(tm, `${uid}-tm`)}
    </div>
  {/if}
  {#if spec.seo.description}
    <div>
      <label class="text-sm font-medium text-strong" for="{uid}-d">{m.ed_seo_desc()}</label>
      <p class="text-xs text-muted">{m.ed_seo_desc_help()}</p>
      <Textarea id="{uid}-d" bind:value={form.seo_description} maxlength={1000} placeholder={form.summary} aria-describedby="{uid}-dm" />
      {@render meter(dm, `${uid}-dm`)}
    </div>
  {/if}
  {#if spec.seo.canonical}
    <div>
      <label class="text-sm font-medium text-strong" for="{uid}-c">{m.ed_seo_canonical()}</label>
      <p class="text-xs text-muted">{m.ed_seo_canonical_help()}</p>
      <Input id="{uid}-c" value={form.canonical_url ?? ''} oninput={(e) => (form.canonical_url = e.currentTarget.value)} placeholder="https://" aria-invalid={!canonicalOk(form.canonical_url ?? '')} />
      {#if !canonicalOk(form.canonical_url ?? '')}<p class="text-xs text-danger-text" role="alert">{m.ed_seo_canonical_bad()}</p>{/if}
    </div>
  {/if}
  {#if spec.seo.share_image}
    <div>
      <span class="text-sm font-medium text-strong">{m.ed_seo_share()}</span>
      <p class="text-xs text-muted">{m.ed_seo_share_help()}</p>
      <MediaPicker {refs} value={form.share_media_uuid ?? ''} label={m.ed_seo_share()} onpick={(u) => ((form.share_media_uuid = u), onchange())} />
    </div>
  {/if}
  {#if spec.seo.noindex}
    <label class="flex items-center gap-2 text-sm text-strong"><input type="checkbox" bind:checked={form.is_noindex} onchange={onchange} /> {m.ed_seo_noindex()}</label>
  {/if}
  <p class="text-sm text-fg">{m.ed_seo_jsonld({ type: spec.jsonld_type })}</p>

  <div>
    <h3 class="mb-2 text-sm font-semibold text-strong">{m.ed_seo_card()}</h3>
    <div class="max-w-md overflow-hidden rounded-card border border-line bg-surface" data-testid="share-card">
      <div class="flex aspect-[1200/630] items-center justify-center bg-surface-muted text-sm text-muted">{shown.img ? refs.mediaName(shown.img) : m.ed_seo_card_noimg()}</div>
      <div class="p-3">
        <p class="text-xs text-muted uppercase">{host}</p>
        <p class="font-semibold text-strong">{shown.title || '—'}</p>
        <p class="line-clamp-2 text-sm text-fg">{shown.desc}</p>
        <p class="mt-1 truncate text-xs text-muted" title="{host}{path}">{host}{path}</p>
      </div>
    </div>
  </div>
</div>
