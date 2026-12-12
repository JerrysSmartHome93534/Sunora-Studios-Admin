<script lang="ts">
  // Tiptap rich text (StarterKit + Link + Image) with a toolbar including undo/redo. Loaded on first use, so Tiptap
  // never sits in the console's first-load bundle. The HTML is sanitized by payload.ts before every save.
  // Only the tags the sanitizer keeps are offered (paragraphs, h2-h4, bold, italic, strike, lists, quote, code, links).
  import { onDestroy, onMount } from 'svelte';
  import type { Editor } from '@tiptap/core';
  import { m } from '#lib/i18n.ts';
  import { cn } from '#lib/utils.ts';

  let { html = $bindable(''), label, onchange }: { html: string; label: string; onchange?: () => void } = $props();
  let host = $state<HTMLDivElement>();
  let editor = $state<Editor | null>(null);
  let tick = $state(0);
  let linkOpen = $state(false);
  let linkUrl = $state('');
  let failed = $state(false);
  const uid = $props.id();

  onMount(async () => {
    try {
      const [{ Editor }, { StarterKit }, { Link }, { Image }] = await Promise.all([import('@tiptap/core'), import('@tiptap/starter-kit'), import('@tiptap/extension-link'), import('@tiptap/extension-image')]);
      if (!host) return;
      editor = new Editor({
        element: host,
        injectCSS: false, // the admin CSP allows no inline <style>
        content: html || '',
        extensions: [StarterKit.configure({ heading: { levels: [2, 3, 4] }, link: false, underline: false }), Link.configure({ openOnClick: false, autolink: true, protocols: ['mailto'] }), Image.configure({ allowBase64: false })],
        editorProps: { attributes: { 'aria-label': label, 'aria-multiline': 'true', role: 'textbox', class: 'rt-area', 'data-testid': 'rich-text' } },
        onUpdate: ({ editor: e }) => {
          const out = e.getHTML();
          html = out === '<p></p>' ? '' : out;
          onchange?.();
        },
        onTransaction: () => tick++,
      });
    } catch {
      failed = true;
    }
  });
  onDestroy(() => editor?.destroy());

  const active = (name: string, attrs?: Record<string, unknown>): boolean => {
    void tick;
    return editor?.isActive(name, attrs) ?? false;
  };
  const can = (what: 'undo' | 'redo'): boolean => {
    void tick;
    return editor ? editor.can()[what]() : false;
  };
  type Cmd = () => void;
  const run = (f: (e: Editor) => void): Cmd => () => editor && f(editor);
  const tools: { key: string; label: () => string; on: Cmd; active: () => boolean }[] = [
    { key: 'b', label: m.ed_rt_bold, on: run((e) => e.chain().focus().toggleBold().run()), active: () => active('bold') },
    { key: 'i', label: m.ed_rt_italic, on: run((e) => e.chain().focus().toggleItalic().run()), active: () => active('italic') },
    { key: 's', label: m.ed_rt_strike, on: run((e) => e.chain().focus().toggleStrike().run()), active: () => active('strike') },
    { key: 'h2', label: m.ed_rt_h2, on: run((e) => e.chain().focus().toggleHeading({ level: 2 }).run()), active: () => active('heading', { level: 2 }) },
    { key: 'h3', label: m.ed_rt_h3, on: run((e) => e.chain().focus().toggleHeading({ level: 3 }).run()), active: () => active('heading', { level: 3 }) },
    { key: 'ul', label: m.ed_rt_bullets, on: run((e) => e.chain().focus().toggleBulletList().run()), active: () => active('bulletList') },
    { key: 'ol', label: m.ed_rt_numbers, on: run((e) => e.chain().focus().toggleOrderedList().run()), active: () => active('orderedList') },
    { key: 'q', label: m.ed_rt_quote, on: run((e) => e.chain().focus().toggleBlockquote().run()), active: () => active('blockquote') },
  ];
  function applyLink(): void {
    if (!editor) return;
    const u = linkUrl.trim();
    if (u) editor.chain().focus().extendMarkRange('link').setLink({ href: u }).run();
    else editor.chain().focus().extendMarkRange('link').unsetLink().run();
    linkOpen = false;
  }
  const btn = 'h-8 rounded-card px-2 text-sm text-fg hover:bg-surface-muted aria-pressed:bg-surface-muted aria-pressed:font-semibold disabled:opacity-[var(--disabled-opacity)]';
</script>

<div class="rounded-card border border-line bg-surface">
  <!-- mousedown is cancelled so a click never takes focus (and the selection) away from the text -->
  <div role="toolbar" tabindex="-1" aria-label={m.ed_rt_toolbar()} aria-controls="{uid}-area" class="flex flex-wrap gap-0.5 border-b border-line p-1" onmousedown={(e) => e.preventDefault()}>
    {#each tools as tl (tl.key)}
      <button type="button" class={btn} aria-pressed={tl.active()} onclick={tl.on} disabled={!editor}>{tl.label()}</button>
    {/each}
    <button type="button" class={btn} aria-pressed={active('link')} aria-expanded={linkOpen} disabled={!editor} onclick={() => ((linkUrl = (editor?.getAttributes('link').href as string) ?? ''), (linkOpen = !linkOpen))}>{m.ed_rt_link()}</button>
    <span class="mx-1 w-px self-stretch bg-line" aria-hidden="true"></span>
    <button type="button" class={btn} disabled={!can('undo')} onclick={run((e) => e.chain().focus().undo().run())} data-testid="rt-undo">{m.ed_rt_undo()}</button>
    <button type="button" class={btn} disabled={!can('redo')} onclick={run((e) => e.chain().focus().redo().run())} data-testid="rt-redo">{m.ed_rt_redo()}</button>
  </div>
  {#if linkOpen}
    <div class="flex flex-wrap items-center gap-2 border-b border-line p-2">
      <label class="text-sm" for="{uid}-link">{m.ed_rt_link_url()}</label>
      <input id="{uid}-link" class="h-8 min-w-48 flex-1 rounded-card border border-line bg-surface px-2 text-sm" placeholder="https://" bind:value={linkUrl} onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), applyLink())} />
      <button type="button" class={cn(btn, 'border border-line')} onclick={applyLink}>{linkUrl.trim() ? m.ed_rt_link_apply() : m.ed_rt_link_remove()}</button>
    </div>
  {/if}
  <div id="{uid}-area" bind:this={host} class="rt min-h-28 px-3 py-2 text-sm text-strong"></div>
  {#if failed}<p class="p-2 text-sm text-danger-text" role="alert">{m.ed_rt_failed()}</p>{/if}
</div>

<style>
  .rt :global(.rt-area) { min-height: 6rem; outline: none; }
  .rt :global(.rt-area p) { margin: 0 0 0.5rem; }
  .rt :global(.rt-area h2) { font-size: 1.25rem; font-weight: 700; margin: 0.75rem 0 0.25rem; }
  .rt :global(.rt-area h3) { font-size: 1.1rem; font-weight: 700; margin: 0.5rem 0 0.25rem; }
  .rt :global(.rt-area ul) { list-style: disc; padding-left: 1.5rem; }
  .rt :global(.rt-area ol) { list-style: decimal; padding-left: 1.5rem; }
  .rt :global(.rt-area blockquote) { border-left: 3px solid var(--border); padding-left: 0.75rem; }
  .rt :global(.rt-area a) { text-decoration: underline; }
</style>
