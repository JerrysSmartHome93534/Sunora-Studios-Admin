// Reference lists the editor pickers need (media, forms, snippets, tags, authors), loaded once per site/locale.
import type { ThemeForm } from '@tpl/theme';
import { contentApi } from './content-api.ts';
import type { Block, MediaRow } from './types.ts';

export class Refs {
  media = $state<MediaRow[]>([]);
  forms = $state<(ThemeForm & { uuid: string })[]>([]);
  snippets = $state<{ uuid: string; display: string; blocks: Block[] }[]>([]);
  tags = $state<{ uuid: string; display: string }[]>([]);
  authors = $state<{ uuid: string; display_name: string }[]>([]);
  loaded = $state(false);

  constructor(
    readonly site: string,
    readonly locale: string,
    /** Entries: tags belong to this collection. Other kinds carry no tags. */
    readonly collection: string | null = null,
  ) {}

  async load(): Promise<void> {
    const [media, forms, snippets, tags, authors] = await Promise.allSettled([contentApi.media(''), contentApi.forms(this.site), contentApi.snippets(this.site, this.locale), this.collection ? contentApi.tags(this.site, this.locale, this.collection) : Promise.resolve([]), contentApi.authors(this.site)]);
    if (media.status === 'fulfilled') this.media = media.value;
    if (forms.status === 'fulfilled') this.forms = forms.value;
    if (snippets.status === 'fulfilled') this.snippets = snippets.value;
    if (tags.status === 'fulfilled') this.tags = tags.value;
    if (authors.status === 'fulfilled') this.authors = authors.value;
    this.loaded = true;
  }

  mediaName = (uuid: string): string => this.media.find((x) => x.media_uuid === uuid)?.original_filename ?? uuid.slice(0, 8);
  mediaRow = (uuid: string): MediaRow | undefined => this.media.find((x) => x.media_uuid === uuid);
  mediaAlt = (uuid: string): string => this.media.find((x) => x.media_uuid === uuid)?.alt?.[this.locale] ?? '';
}
