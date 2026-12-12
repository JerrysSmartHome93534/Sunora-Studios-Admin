<script lang="ts">
  import { untrack } from 'svelte';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Plus from '@lucide/svelte/icons/plus';
  import Tags from '@lucide/svelte/icons/tags';
  import Trash from '@lucide/svelte/icons/trash';
  import Empty from '#lib/components/shell/Empty.svelte';
  import LoadError from '#lib/components/shell/LoadError.svelte';
  import PageHead from '#lib/components/shell/PageHead.svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Dialog from '#lib/components/ui/Dialog.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import Table from '#lib/components/ui/Table.svelte';
  import Tabs from '#lib/components/ui/Tabs.svelte';
  import Textarea from '#lib/components/ui/Textarea.svelte';
  import { api, ApiError, SessionEndedError } from '#lib/api.ts';
  import { m, t } from '#lib/i18n.ts';
  import { session } from '#lib/stores/session.svelte.ts';
  import { toasts } from '#lib/stores/toast.svelte.ts';
  import ConfirmDialog from '#lib/structure/ConfirmDialog.svelte';
  import { report } from '#lib/structure/errors.ts';
  import Field from '#lib/structure/Field.svelte';
  import HelpNote from '#lib/structure/HelpNote.svelte';
  import MediaPicker from '#lib/structure/MediaPicker.svelte';
  import { scope } from '#lib/structure/scope.svelte.ts';
  import ScopeNote from '#lib/structure/ScopeNote.svelte';
  import { isHttpsUrl, slugProblem, slugify } from '#lib/structure/slug.ts';
  import type { Author, AuthorLink, Tag } from '#lib/structure/types.ts';

  let tab = $state('tags');
  // A tag belongs to one collection: the Tags tab works on one of the site's collections at a time.
  const siteCollections = $derived((session.data?.collections ?? []).filter((c) => c.site === scope.site));
  let pickedCollection = $state('');
  const tagCollection = $derived(siteCollections.some((c) => c.code === pickedCollection) ? pickedCollection : (siteCollections[0]?.code ?? ''));
  let tags = $state<Tag[]>([]);
  let authors = $state<Author[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);

  async function load(): Promise<void> {
    loading = true;
    error = null;
    try {
      const [a, b] = await Promise.all([
        tagCollection ? api.get<{ tags: Tag[] }>('/api/tags', { site: scope.site, locale: scope.locale, collection: tagCollection }) : Promise.resolve({ tags: [] as Tag[] }),
        api.get<{ authors: Author[] }>('/api/authors', { site: scope.site }),
      ]);
      tags = a.tags;
      authors = b.authors;
    } catch (e) {
      if (!(e instanceof SessionEndedError)) error = e instanceof ApiError ? e.code : 'network';
    } finally {
      loading = false;
    }
  }
  let key = $state('');
  $effect(() => {
    const k = `${scope.key}|${tagCollection}`;
    untrack(() => {
      if (scope.ready && k !== key) {
        key = k;
        void load();
      }
    });
  });

  // --- tag dialog (add and edit)
  let tagOpen = $state(false);
  let tagEdit = $state<Tag | null>(null);
  let tDisplay = $state('');
  let tSlug = $state('');
  let tDesc = $state('');
  let busy = $state(false);
  const tagProblem = $derived(slugProblem(tSlug, tags.filter((x) => x.uuid !== tagEdit?.uuid).map((x) => x.slug)));
  const problemText = (p: string | null): string | null => (p ? t(`sx_slug_${p}`) : null);

  function openTag(tag: Tag | null): void {
    tagEdit = tag;
    tDisplay = tag?.display ?? '';
    tSlug = tag?.slug ?? '';
    tDesc = tag?.description ?? '';
    tagOpen = true;
  }
  async function saveTag(): Promise<void> {
    if (!tDisplay.trim() || tagProblem) return;
    busy = true;
    try {
      if (tagEdit) await api.patch(`/api/tags/${tagEdit.uuid}`, { row_version: tagEdit.row_version, display: tDisplay.trim(), slug: tSlug || slugify(tDisplay), description: tDesc });
      else await api.post('/api/tags', { site: scope.site, collection: tagCollection, locale: scope.locale, display: tDisplay.trim(), ...(tSlug ? { slug: tSlug } : {}), description: tDesc });
      tagOpen = false;
      toasts.push(m.sx_saved(), 'success');
      await load();
    } catch (e) {
      if (report(e)) await load();
    } finally {
      busy = false;
    }
  }
  let delTag = $state<Tag | null>(null);
  let delTagOpen = $state(false);
  async function removeTag(): Promise<void> {
    if (!delTag) return;
    busy = true;
    try {
      await api.delete(`/api/tags/${delTag.uuid}?row_version=${delTag.row_version}`);
      delTagOpen = false;
      toasts.push(m.sx_deleted(), 'success');
      await load();
    } catch (e) {
      report(e);
      delTagOpen = false;
      await load();
    } finally {
      busy = false;
    }
  }

  // --- author dialog
  let auOpen = $state(false);
  let auEdit = $state<Author | null>(null);
  let aName = $state('');
  let aSlug = $state('');
  let aBio = $state('');
  let aAvatar = $state<string | null>(null);
  let aLinks = $state<AuthorLink[]>([]);
  const authorProblem = $derived(slugProblem(aSlug, authors.filter((x) => x.uuid !== auEdit?.uuid).map((x) => x.slug)));
  const badLink = $derived(aLinks.some((l) => !l.label.trim() || !isHttpsUrl(l.url)));

  function openAuthor(a: Author | null): void {
    auEdit = a;
    aName = a?.display_name ?? '';
    aSlug = a?.slug ?? '';
    aBio = a?.bio[scope.locale] ?? '';
    aAvatar = a?.avatar_media_uuid ?? null;
    aLinks = a ? a.links.map((l) => ({ ...l })) : [];
    auOpen = true;
  }
  async function saveAuthor(): Promise<void> {
    if (!aName.trim() || authorProblem || badLink) return;
    busy = true;
    const bio = { ...(auEdit?.bio ?? {}), [scope.locale]: aBio };
    if (!aBio) delete bio[scope.locale];
    const links = aLinks.map((l) => ({ label: l.label.trim(), url: l.url.trim() }));
    try {
      if (auEdit) await api.patch(`/api/authors/${auEdit.uuid}`, { row_version: auEdit.row_version, display_name: aName.trim(), slug: aSlug || slugify(aName), bio, avatar_media_uuid: aAvatar, links });
      else await api.post('/api/authors', { site: scope.site, display_name: aName.trim(), ...(aSlug ? { slug: aSlug } : {}), bio, avatar_media_uuid: aAvatar, links });
      auOpen = false;
      toasts.push(m.sx_saved(), 'success');
      await load();
    } catch (e) {
      if (report(e)) await load();
    } finally {
      busy = false;
    }
  }
  let delAuthor = $state<Author | null>(null);
  let delAuthorOpen = $state(false);
  async function removeAuthor(): Promise<void> {
    if (!delAuthor) return;
    busy = true;
    try {
      await api.delete(`/api/authors/${delAuthor.uuid}?row_version=${delAuthor.row_version}`);
      delAuthorOpen = false;
      toasts.push(m.sx_deleted(), 'success');
      await load();
    } catch (e) {
      report(e);
      delAuthorOpen = false;
      await load();
    } finally {
      busy = false;
    }
  }
  const tabs = $derived([
    { value: 'tags', label: m.sx_tags_tab() },
    { value: 'authors', label: m.sx_authors_tab() },
  ]);
</script>

<PageHead title={t('sec_tags')} lede={t('help_tags')} />
<HelpNote id="tags">
  <p>{m.sx_tags_help_1()}</p>
  <p>{m.sx_tags_help_2()}</p>
</HelpNote>
<ScopeNote />

{#if error && !tags.length && !authors.length}
  <LoadError detail={error} onretry={() => load()} />
{:else}
  <Tabs {tabs} bind:value={tab} label={t('sec_tags')}>
    {#snippet panel(v)}
      {#if loading && !tags.length && !authors.length}
        <div class="h-40 animate-pulse rounded-card bg-surface-muted" role="status" aria-label={m.loading()}></div>
      {:else if v === 'tags'}
        <div class="mb-3 flex flex-wrap items-end justify-between gap-2">
          <label class="text-sm">{m.sx_tags_collection()}<br />
            <select class="h-9 rounded-card border border-line bg-surface px-2 text-sm" value={tagCollection} onchange={(e) => (pickedCollection = e.currentTarget.value)} data-testid="tag-collection" disabled={!siteCollections.length}>
              {#each siteCollections as c (c.code)}<option value={c.code}>{c.label}</option>{/each}
            </select>
          </label>
          <Button onclick={() => openTag(null)} data-testid="add-tag" disabled={!tagCollection}><Plus class="size-4" aria-hidden="true" />{m.sx_tags_add()}</Button>
        </div>
        {#if !siteCollections.length}
          <Empty icon={Tags} title={m.sx_tags_no_collections()} hint={m.sx_tags_no_collections_hint()} />
        {:else if !tags.length}
          <Empty icon={Tags} title={m.sx_tags_empty()} hint={m.sx_tags_empty_hint()} />
        {:else}
          <Table caption={m.sx_tags_tab()}>
            <thead><tr><th>{m.sx_col_name()}</th><th>{m.sx_col_slug()}</th><th class="text-right">{m.sx_col_uses()}</th><th>{m.sx_col_description()}</th><th><span class="sr-only">{m.sx_col_actions()}</span></th></tr></thead>
            <tbody data-testid="tag-rows">
              {#each tags as tg (tg.uuid)}
                <tr data-tag={tg.slug}>
                  <td class="font-medium text-strong">{tg.display}</td>
                  <td class="font-mono text-xs">{tg.slug}</td>
                  <td class="text-right tabular-nums">{tg.uses ?? 0}</td>
                  <td class="max-w-xs truncate text-muted" title={tg.description}>{tg.description}</td>
                  <td class="text-right whitespace-nowrap">
                    <Button variant="ghost" size="icon" aria-label={m.sx_edit_named({ name: tg.display })} onclick={() => openTag(tg)}><Pencil class="size-4" aria-hidden="true" /></Button>
                    <Button variant="ghost" size="icon" aria-label={m.sx_delete_named({ name: tg.display })} onclick={() => ((delTag = tg), (delTagOpen = true))}><Trash class="size-4" aria-hidden="true" /></Button>
                  </td>
                </tr>
              {/each}
            </tbody>
          </Table>
        {/if}
      {:else}
        <div class="mb-3 flex justify-end"><Button onclick={() => openAuthor(null)} data-testid="add-author"><Plus class="size-4" aria-hidden="true" />{m.sx_authors_add()}</Button></div>
        {#if !authors.length}
          <Empty icon={Tags} title={m.sx_authors_empty()} hint={m.sx_authors_empty_hint()} />
        {:else}
          <Table caption={m.sx_authors_tab()}>
            <thead><tr><th>{m.sx_col_name()}</th><th>{m.sx_col_slug()}</th><th>{m.sx_col_bio()}</th><th><span class="sr-only">{m.sx_col_actions()}</span></th></tr></thead>
            <tbody data-testid="author-rows">
              {#each authors as a (a.uuid)}
                <tr data-author={a.slug}>
                  <td class="font-medium text-strong">{a.display_name}</td>
                  <td class="font-mono text-xs">{a.slug}</td>
                  <td class="max-w-xs truncate text-muted" title={a.bio[scope.locale] ?? ''}>{a.bio[scope.locale] ?? ''}</td>
                  <td class="text-right whitespace-nowrap">
                    <Button variant="ghost" size="icon" aria-label={m.sx_edit_named({ name: a.display_name })} onclick={() => openAuthor(a)}><Pencil class="size-4" aria-hidden="true" /></Button>
                    <Button variant="ghost" size="icon" aria-label={m.sx_delete_named({ name: a.display_name })} onclick={() => ((delAuthor = a), (delAuthorOpen = true))}><Trash class="size-4" aria-hidden="true" /></Button>
                  </td>
                </tr>
              {/each}
            </tbody>
          </Table>
        {/if}
      {/if}
    {/snippet}
  </Tabs>
{/if}

<Dialog bind:open={tagOpen} title={tagEdit ? m.sx_tags_edit() : m.sx_tags_add()}>
  <form
    class="flex flex-col gap-3"
    onsubmit={(e) => {
      e.preventDefault();
      void saveTag();
    }}
  >
    <Field label={m.sx_col_name()} id="tag-name"><Input id="tag-name" bind:value={tDisplay} required maxlength={100} data-testid="tag-name" /></Field>
    <Field label={m.sx_col_slug()} id="tag-slug" help={m.sx_slug_help({ example: slugify(tDisplay || 'my tag') })} error={problemText(tagProblem)}>
      <Input id="tag-slug" bind:value={tSlug} placeholder={slugify(tDisplay || 'my tag')} aria-invalid={tagProblem ? 'true' : undefined} data-testid="tag-slug" />
    </Field>
    <Field label={m.sx_col_description()} id="tag-desc"><Textarea id="tag-desc" bind:value={tDesc} maxlength={1000} /></Field>
    <div class="flex justify-end gap-2">
      <Button variant="outline" onclick={() => (tagOpen = false)}>{m.sx_cancel()}</Button>
      <Button type="submit" disabled={busy || !tDisplay.trim() || !!tagProblem} data-testid="tag-save">{m.sx_save()}</Button>
    </div>
  </form>
</Dialog>

<Dialog bind:open={auOpen} title={auEdit ? m.sx_authors_edit() : m.sx_authors_add()}>
  <form
    class="flex flex-col gap-3"
    onsubmit={(e) => {
      e.preventDefault();
      void saveAuthor();
    }}
  >
    <Field label={m.sx_col_name()} id="au-name"><Input id="au-name" bind:value={aName} required maxlength={200} data-testid="author-name" /></Field>
    <Field label={m.sx_col_slug()} id="au-slug" help={m.sx_slug_help({ example: slugify(aName || 'my name') })} error={problemText(authorProblem)}>
      <Input id="au-slug" bind:value={aSlug} placeholder={slugify(aName || 'my name')} aria-invalid={authorProblem ? 'true' : undefined} />
    </Field>
    <Field label={m.sx_author_bio({ locale: scope.locale.toUpperCase() })} id="au-bio" help={m.sx_author_bio_help()}><Textarea id="au-bio" bind:value={aBio} maxlength={2000} /></Field>
    <div class="flex flex-col gap-1">
      <span class="text-sm font-medium text-strong">{m.sx_author_avatar()}</span>
      <MediaPicker value={aAvatar} onchange={(u) => (aAvatar = u)} label={m.sx_author_avatar()} />
    </div>
    <fieldset class="flex flex-col gap-2">
      <legend class="text-sm font-medium text-strong">{m.sx_author_links()}</legend>
      {#each aLinks as l, i (i)}
        <div class="flex gap-2">
          <Input bind:value={l.label} placeholder={m.sx_author_link_label()} aria-label={m.sx_author_link_label()} class="w-32" />
          <Input bind:value={l.url} placeholder="https://" aria-label={m.sx_author_link_url()} aria-invalid={l.url && !isHttpsUrl(l.url) ? 'true' : undefined} />
          <Button variant="ghost" size="icon" aria-label={m.sx_remove()} onclick={() => (aLinks = aLinks.filter((_, j) => j !== i))}><Trash class="size-4" aria-hidden="true" /></Button>
        </div>
      {/each}
      {#if badLink}<p role="alert" class="text-xs text-danger-text">{m.sx_author_link_bad()}</p>{/if}
      <div><Button variant="outline" size="sm" onclick={() => (aLinks = [...aLinks, { label: '', url: '' }])}>{m.sx_author_link_add()}</Button></div>
    </fieldset>
    <div class="flex justify-end gap-2">
      <Button variant="outline" onclick={() => (auOpen = false)}>{m.sx_cancel()}</Button>
      <Button type="submit" disabled={busy || !aName.trim() || !!authorProblem || badLink} data-testid="author-save">{m.sx_save()}</Button>
    </div>
  </form>
</Dialog>

<ConfirmDialog bind:open={delTagOpen} title={m.sx_tags_delete_title()} confirmLabel={m.sx_delete()} danger {busy} onconfirm={removeTag}><p>{m.sx_tags_delete_body({ name: delTag?.display ?? '', count: delTag?.uses ?? 0 })}</p></ConfirmDialog>
<ConfirmDialog bind:open={delAuthorOpen} title={m.sx_authors_delete_title()} confirmLabel={m.sx_delete()} danger {busy} onconfirm={removeAuthor}><p>{m.sx_authors_delete_body({ name: delAuthor?.display_name ?? '' })}</p></ConfirmDialog>
