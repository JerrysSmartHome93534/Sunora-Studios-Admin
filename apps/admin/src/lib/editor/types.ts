// Client copies of the content API shapes (packages/admin-core/src/modules/content). Only what the editor reads.
import type { Block } from '@tpl/core/blocks';
import type { Check } from '@tpl/core/seo';

export type { Block, Check };
export type Status = 'draft' | 'published' | 'unpublished';

/** What a person edits (admin-core ItemData). */
export interface ItemData {
  title: string;
  slug: string;
  summary: string;
  fields: Record<string, unknown>;
  blocks: Block[];
  seo_title: string;
  seo_description: string;
  canonical_url: string | null;
  share_media_uuid: string | null;
  is_noindex: boolean;
  is_featured: boolean;
  tag_uuids: string[];
  author_uuids: string[];
}

export interface ItemView {
  uuid: string;
  site: string;
  locale: string;
  kind: string;
  /** Entries: the collection code. */
  collection: string | null;
  manual_position: number | null;
  translation_uuid: string;
  parent_uuid: string | null;
  path: string;
  status: Status;
  published_at: string | null;
  publish_at: string | null;
  unpublish_at: string | null;
  assistant_touched: boolean;
  has_pending_draft: boolean;
  cache_clearing: boolean;
  row_version: number;
  modified_by: string;
  modified_at: string;
  deleted_at: string | null;
  data: ItemData;
  live: ItemData;
  checks: Check[];
}

export interface ItemSummary {
  uuid: string;
  site: string;
  locale: string;
  kind: string;
  collection: string | null;
  manual_position: number | null;
  /** Live fields (year, event date, cover image...). */
  fields: Record<string, unknown>;
  title: string;
  path: string;
  status: Status;
  published_at: string | null;
  first_published_at: string | null;
  publish_at: string | null;
  unpublish_at: string | null;
  assistant_touched: boolean;
  has_pending_draft: boolean;
  modified_by: string;
  modified_at: string;
  row_version: number;
  parent_uuid: string | null;
}

export interface TreeNode {
  uuid: string;
  parent_uuid: string | null;
  kind: string;
  title: string;
  path: string;
  status: Status;
  sort_order: number;
  has_pending_draft: boolean;
  row_version: number;
  children: TreeNode[];
}

export interface Part {
  added?: true;
  removed?: true;
  value: string;
}
export interface FieldChange {
  field: string;
  type: 'text' | 'blocks' | 'value';
  before: unknown;
  after: unknown;
  parts?: Part[];
}

export interface Revision {
  version: number;
  action: string;
  status: string;
  modified_by: string;
  at: string;
}

export interface TranslationRow {
  locale: string;
  is_default: boolean;
  status: 'missing' | 'draft' | 'published' | 'outdated';
  uuid: string | null;
  title: string | null;
  path: string | null;
}

export interface PreviewLinkRow {
  uuid: string;
  created_by: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  status: 'active' | 'expired' | 'revoked';
}

export interface MediaRow {
  media_uuid: string;
  kind: 'image' | 'document';
  original_filename: string;
  alt: Record<string, string>;
  width_px: number | null;
  height_px: number | null;
  // Present in GET /api/media rows; mediaUrl() needs them to build image URLs.
  current_version?: number;
  mime_type?: string;
  variants?: { code: string; width_px: number | null }[];
}
export interface Ref {
  uuid: string;
  label: string;
}
