// Shapes the structure screens read from the Worker (packages/admin-core/src/modules/content/*).

export interface ContentRef {
  uuid: string;
  title: string | null;
  status: string | null;
}
export interface BoardCard {
  uuid: string;
  site: string | null;
  stage: string;
  title: string;
  notes: string;
  platform: string | null;
  due_at: string | null;
  content: ContentRef | null;
  sort_order: number;
  row_version: number;
  modified_by: string;
}
export interface BoardStageData {
  code: string;
  label: string;
  cards: BoardCard[];
}
export interface ContentSummary {
  uuid: string;
  site: string;
  locale: string;
  kind: string;
  collection?: string | null;
  title: string;
  slug: string;
  path: string;
  status: string;
  publish_at: string | null;
  unpublish_at: string | null;
  assistant_touched: boolean;
  row_version: number;
}
export interface Tag {
  uuid: string;
  collection?: string | null;
  locale: string;
  slug: string;
  display: string;
  description: string;
  uses?: number;
  row_version: number;
}
export interface AuthorLink {
  label: string;
  url: string;
}
export interface Author {
  uuid: string;
  slug: string;
  display_name: string;
  bio: Record<string, string>;
  avatar_media_uuid: string | null;
  links: AuthorLink[];
  row_version: number;
}
export interface MenuItem {
  uuid: string;
  parent_uuid: string | null;
  sort_order: number;
  label: string;
  content_uuid: string | null;
  content_title: string | null;
  content_path: string | null;
  content_status: string | null;
  external_url: string | null;
  is_new_tab: boolean;
  row_version: number;
}
export interface Menu {
  uuid: string;
  locale: string;
  menu_code: string;
  display: string;
  row_version: number;
  items: MenuItem[];
}
export interface Snippet {
  uuid: string;
  locale: string;
  translation_uuid: string;
  display: string;
  blocks: Record<string, unknown>[];
  row_version: number;
  modified_by: string;
  modified_at: string;
  uses?: number;
}
export interface SnippetUsage {
  uuid: string;
  title: string;
  path: string;
  status: string;
  kind: string;
  collection?: string | null;
  locale: string;
}
export interface SettingValue<T = unknown> {
  value: T;
  row_version: number;
}
export interface Redirect {
  uuid: string;
  from_path: string;
  to: string;
  http_status: number;
  source: string;
  row_version: number;
  created_at: string;
  active: boolean;
}
export interface NotFoundSuggestion {
  path: string;
  hits: number;
  suggestion: { uuid: string; title: string; path: string; score: number } | null;
}
export interface MediaItem {
  media_uuid: string;
  original_filename: string;
  kind: 'image' | 'document';
  alt: Record<string, string>;
}
export interface SearchHit {
  uuid: string;
  title: string;
  path: string;
  kind: string;
}
