<script lang="ts">
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Trash from '@lucide/svelte/icons/trash';
  import Button from '#lib/components/ui/Button.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import Select from '#lib/components/ui/Select.svelte';
  import Textarea from '#lib/components/ui/Textarea.svelte';
  import { m, t } from '#lib/i18n.ts';
  import Field from './Field.svelte';
  import MediaPicker from './MediaPicker.svelte';
  import { blockProblem, type Block } from './snippetBlocks.ts';

  let { blocks = $bindable() }: { blocks: Block[] } = $props();
  let jsonText = $state<Record<number, string>>({});
  const move = (i: number, d: -1 | 1): void => {
    const j = i + d;
    if (j < 0 || j >= blocks.length) return;
    const next = [...blocks];
    [next[i], next[j]] = [next[j]!, next[i]!];
    blocks = next;
  };
  const levelOptions = ['2', '3', '4'].map((v) => ({ value: v, label: `H${v}` }));
  const providerOptions = ['youtube', 'vimeo', 'spotify', 'soundcloud'].map((v) => ({ value: v, label: v }));
  const styleOptions = [
    { value: 'primary', label: m.sx_snippet_style_primary() },
    { value: 'secondary', label: m.sx_snippet_style_secondary() },
  ];
  function setJson(i: number, text: string): void {
    jsonText[i] = text;
    try {
      const v = JSON.parse(text);
      if (v && typeof v === 'object' && !Array.isArray(v)) blocks[i] = v as Block;
    } catch {
      /* keep typing; the problem is shown below */
    }
  }
</script>

<ol class="flex flex-col gap-3" data-testid="blocks">
  {#each blocks as b, i (i)}
    {@const problem = blockProblem(b)}
    <li class="rounded-card border border-line p-3" data-block={b.type}>
      <div class="mb-2 flex items-center justify-between gap-2">
        <h3 class="text-sm font-semibold text-strong">{i + 1}. {t(`sx_block_${b.type}`) === `sx_block_${b.type}` ? String(b.type) : t(`sx_block_${b.type}`)}</h3>
        <div class="flex">
          <Button variant="ghost" size="icon" aria-label={m.sx_snippet_block_up()} disabled={i === 0} onclick={() => move(i, -1)}><ArrowUp class="size-4" aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon" aria-label={m.sx_snippet_block_down()} disabled={i === blocks.length - 1} onclick={() => move(i, 1)}><ArrowDown class="size-4" aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon" aria-label={m.sx_remove()} onclick={() => (blocks = blocks.filter((_, j) => j !== i))}><Trash class="size-4" aria-hidden="true" /></Button>
        </div>
      </div>
      <div class="flex flex-col gap-2">
        {#if b.type === 'rich_text'}
          <Field label={m.sx_snippet_html()} id="b{i}-html" help={m.sx_snippet_html_help()}><Textarea id="b{i}-html" bind:value={b.html} class="font-mono" data-testid="block-html" /></Field>
        {:else if b.type === 'heading'}
          <div class="flex gap-2">
            <Select label={m.sx_snippet_level()} options={levelOptions} value={String(b.level ?? 2)} onchange={(v) => (b.level = Number(v))} class="min-w-20" />
            <Input bind:value={b.text} aria-label={m.sx_snippet_text()} maxlength={300} data-testid="block-text" />
          </div>
        {:else if b.type === 'image'}
          <MediaPicker value={b.media_uuid || null} onchange={(u) => (b.media_uuid = u ?? '')} label={m.sx_block_image()} />
          <Field label={m.sx_snippet_alt()} id="b{i}-alt"><Input id="b{i}-alt" bind:value={b.alt} maxlength={500} /></Field>
          <Field label={m.sx_snippet_caption()} id="b{i}-cap"><Input id="b{i}-cap" bind:value={b.caption} maxlength={500} /></Field>
        {:else if b.type === 'quote'}
          <Field label={m.sx_snippet_quote()} id="b{i}-q"><Textarea id="b{i}-q" bind:value={b.text} maxlength={2000} /></Field>
          <div class="grid gap-2 sm:grid-cols-2">
            <Field label={m.sx_snippet_source()} id="b{i}-s"><Input id="b{i}-s" bind:value={b.source} maxlength={200} /></Field>
            <Field label={m.sx_snippet_outlet()} id="b{i}-o"><Input id="b{i}-o" bind:value={b.outlet} maxlength={200} /></Field>
          </div>
        {:else if b.type === 'button'}
          <div class="grid gap-2 sm:grid-cols-2">
            <Field label={m.sx_snippet_btn_label()} id="b{i}-l"><Input id="b{i}-l" bind:value={b.label} maxlength={100} data-testid="block-label" /></Field>
            <Field label={m.sx_snippet_btn_url()} id="b{i}-u" help={m.sx_snippet_btn_url_help()}><Input id="b{i}-u" bind:value={b.url} data-testid="block-url" /></Field>
          </div>
          <Select label={m.sx_snippet_style()} options={styleOptions} value={String(b.style ?? 'primary')} onchange={(v) => (b.style = v)} />
        {:else if b.type === 'embed'}
          <Select label={m.sx_snippet_provider()} options={providerOptions} value={String(b.provider ?? 'youtube')} onchange={(v) => (b.provider = v)} />
          <Field label={m.sx_snippet_embed_url()} id="b{i}-e" help={m.sx_snippet_embed_help()}><Input id="b{i}-e" bind:value={b.url} placeholder="https://" /></Field>
          <Field label={m.sx_snippet_embed_title()} id="b{i}-et"><Input id="b{i}-et" bind:value={b.title} maxlength={200} /></Field>
        {:else if b.type === 'code'}
          <Field label={m.sx_snippet_language()} id="b{i}-lang"><Input id="b{i}-lang" bind:value={b.language} maxlength={30} /></Field>
          <Field label={m.sx_snippet_code()} id="b{i}-code"><Textarea id="b{i}-code" bind:value={b.code} class="font-mono" maxlength={20000} /></Field>
        {:else if b.type === 'divider'}
          <p class="text-sm text-muted">{m.sx_snippet_divider()}</p>
        {:else}
          <Field label={m.sx_snippet_json()} id="b{i}-json" help={m.sx_snippet_json_help()}>
            <Textarea id="b{i}-json" value={jsonText[i] ?? JSON.stringify(b, null, 2)} oninput={(e) => setJson(i, (e.currentTarget as HTMLTextAreaElement).value)} class="font-mono" />
          </Field>
        {/if}
        {#if problem}<p role="alert" class="text-xs text-danger-text">{t(`sx_blockprob_${problem}`)}</p>{/if}
      </div>
    </li>
  {/each}
</ol>
