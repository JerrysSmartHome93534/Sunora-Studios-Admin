// Typed calls for the content endpoints the editor uses (admin-core modules/content). All go through lib/api.ts.
import { api, type Query } from '../api.ts';
import type { FieldChange, ItemData, ItemSummary, ItemView, MediaRow, PreviewLinkRow, Revision, TranslationRow, TreeNode } from './types.ts';
import type { ThemeForm } from '@tpl/theme';
import type { Block } from './types.ts';

const C = '/api/content';
export const contentApi = {
  list: (q: Query) => api.get<{ items: ItemSummary[]; next_cursor: string | null }>(C, q),
  tree: (site: string, locale: string) => api.get<{ tree: TreeNode[] }>(`${C}/tree`, { site, locale }),
  get: (uuid: string) => api.get<{ item: ItemView }>(`${C}/${uuid}`).then((r) => r.item),
  create: (b: { site: string; locale: string; kind?: string; collection?: string; title: string; parent_uuid?: string | null }) => api.post<{ item: ItemView }>(C, b).then((r) => r.item),
  /** Curated lists: drop `uuid` before `before_uuid` (null = at the end). */
  position: (uuid: string, row_version: number, before_uuid: string | null) => api.post<{ changed: boolean; item: ItemView }>(`${C}/${uuid}/position`, { row_version, before_uuid }),
  update: (uuid: string, row_version: number, data: Partial<ItemData>) => api.patch<{ changed: boolean; item: ItemView }>(`${C}/${uuid}`, { row_version, data }),
  move: (uuid: string, row_version: number, parent_uuid: string | null, before_uuid: string | null) => api.post<{ changed: boolean; item: ItemView }>(`${C}/${uuid}/move`, { row_version, parent_uuid, before_uuid }),
  copy: (uuid: string, with_children: boolean) => api.post<{ items: { uuid: string; title: string; path: string }[] }>(`${C}/${uuid}/copy`, { with_children }),
  bulk: (body: Record<string, unknown>) => api.post<Record<string, unknown>>(`${C}/bulk`, body),
  publish: (uuid: string, row_version: number, acknowledged_diff: boolean) => api.post<{ item: ItemView }>(`${C}/${uuid}/publish`, { row_version, acknowledged_diff }).then((r) => r.item),
  unpublish: (uuid: string, row_version: number) => api.post<{ item: ItemView }>(`${C}/${uuid}/unpublish`, { row_version }).then((r) => r.item),
  schedule: (uuid: string, b: { row_version: number; publish_at?: string | null; unpublish_at?: string | null; acknowledged_diff?: boolean }) => api.post<{ item: ItemView }>(`${C}/${uuid}/schedule`, b).then((r) => r.item),
  diff: (uuid: string) => api.get<{ changes: FieldChange[]; assistant_touched: boolean }>(`${C}/${uuid}/diff`),
  revisions: (uuid: string, cursor?: string | null) => api.get<{ revisions: Revision[]; next_cursor: string | null }>(`${C}/${uuid}/revisions`, { cursor, limit: 50 }),
  compare: (uuid: string, a: number, b: number) => api.get<{ a: Revision; b: Revision; changes: FieldChange[] }>(`${C}/${uuid}/revisions/compare`, { a, b }),
  revert: (uuid: string, version: number, row_version: number) => api.post<{ changed: boolean; item: ItemView }>(`${C}/${uuid}/revisions/${version}/revert`, { row_version }),
  trash: (uuid: string, row_version: number) => api.post<{ item: ItemView }>(`${C}/${uuid}/trash`, { row_version }),
  restore: (uuid: string, row_version: number) => api.post<{ item: ItemView }>(`${C}/${uuid}/restore`, { row_version }),
  trashList: (q: Query) => api.get<{ items: (ItemSummary & { deleted_at: string })[]; next_cursor: string | null }>(`${C}/trash`, q),
  translations: (uuid: string) => api.get<{ locales: TranslationRow[] }>(`${C}/${uuid}/translations`).then((r) => r.locales),
  translate: (uuid: string, locale: string) => api.post<{ parent_missing: boolean; item: ItemView }>(`${C}/${uuid}/translations`, { locale }),
  previewLinks: (uuid: string) => api.get<{ links: PreviewLinkRow[] }>(`${C}/${uuid}/preview-links`).then((r) => r.links),
  previewLink: (uuid: string) => api.post<{ uuid: string; token: string; expires_at: string; url: string }>(`${C}/${uuid}/preview-link`, {}),
  revokeLink: (uuid: string, link: string) => api.delete<{ revoked: boolean }>(`${C}/${uuid}/preview-link/${link}`),
  // reference lists for pickers
  media: (q: string) => api.get<{ items: MediaRow[] }>('/api/media', { kind: 'image', q, limit: 60 }).then((r) => r.items),
  forms: (site: string) => api.get<{ items: (ThemeForm & { uuid: string })[] }>('/api/forms', { site }).then((r) => r.items),
  snippets: (site: string, locale: string) => api.get<{ snippets: { uuid: string; display: string; blocks: Block[] }[] }>('/api/snippets', { site, locale }).then((r) => r.snippets),
  tags: (site: string, locale: string, collection?: string | null) => api.get<{ tags: { uuid: string; display: string }[] }>('/api/tags', { site, locale, collection }).then((r) => r.tags),
  authors: (site: string) => api.get<{ authors: { uuid: string; display_name: string }[] }>('/api/authors', { site }).then((r) => r.authors),
};
