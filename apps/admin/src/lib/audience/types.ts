// Shapes the audience screens read (the Worker's JSON; see packages/admin-core/src/modules/audience/*.ts).
export interface MediaVariant {
  code: string;
  width_px: number | null;
  height_px: number | null;
  mime_type: string;
  size_bytes: number;
}
export interface MediaEntry {
  media_uuid: string;
  current_version: number;
  kind: 'image' | 'document';
  mime_type: string;
  original_filename: string;
  size_bytes: number;
  width_px: number | null;
  height_px: number | null;
  alt: Record<string, string>;
  caption: Record<string, string>;
  credit: string;
  focal_x: number;
  focal_y: number;
  variants: MediaVariant[];
  row_version: number;
  created_at_utc: string;
  modified_at_utc: string;
  deleted_at_utc: string | null;
}
export interface UsagePage {
  uuid: string;
  title: string;
  path: string;
  kind: string;
  collection?: string | null;
  locale: string;
  site: string;
  version_number: number;
}
export interface MediaVersion {
  version_number: number;
  mime_type: string;
  size_bytes: number;
  created_at_utc: string;
  removed_at_utc: string | null;
}

export interface FormSpec {
  name: string;
  type: 'text' | 'email' | 'textarea' | 'select' | 'checkbox';
  label_json: Record<string, string>;
  required?: boolean;
  max_length?: number;
  options?: { value: string; label_json?: Record<string, string> }[];
}
export interface FormEntry {
  uuid: string;
  site_code: string;
  form_code: string;
  display: string;
  fields: FormSpec[];
  settings: { turnstile?: boolean; success_message?: Record<string, string>; notify_to?: string };
  row_version: number;
  created_at_utc: string;
  modified_at_utc: string;
  deleted_at_utc: string | null;
}

export type MessageStatus = 'new' | 'read' | 'replied' | 'archived' | 'spam';
export interface MessageEntry {
  uuid: string;
  site: string;
  form: string | null;
  form_uuid: string | null;
  name: string;
  email: string;
  body: string;
  fields: Record<string, unknown>;
  status: MessageStatus;
  country: string | null;
  is_test: boolean;
  erased_at_utc: string | null;
  row_version: number;
  created_at_utc: string;
}
export interface SignupEntry {
  uuid: string;
  site: string;
  email: string;
  utm_source: string | null;
  country: string | null;
  is_test: boolean;
  erased_at_utc: string | null;
  created_at_utc: string;
}
export interface InboxCounts {
  since: string;
  new_messages_7d: { total: number; by_site: Record<string, number> };
  signups_7d: { total: number; by_site: Record<string, number> };
  unhandled_messages: number;
}

export interface ContactRow {
  uuid: string;
  display_name: string;
  lifecycle_code: string;
  is_test: boolean;
  row_version: number;
  modified_at_utc: string;
  email: string | null;
}
export interface ContactDetail {
  uuid: string;
  display_name: string;
  lifecycle_code: string;
  notes: string;
  is_test: boolean;
  row_version: number;
  created_at_utc: string;
  modified_at_utc: string;
  merged_into: string | null;
  merged_from: string[];
  identities: { channel: string; value: string; normalized: string; is_primary: number; source: string; created_at_utc: string }[];
  consent: { channel: string; basis: string; source_text: string; created_by: string; created_at_utc: string }[];
  touches: { touch: string; source_table: string; occurred_at_utc: string }[];
}
export interface DuplicateRow {
  uuid: string;
  reason: string;
  score: number;
  status: string;
  a_uuid: string;
  a_name: string;
  a_row_version: number;
  b_uuid: string;
  b_name: string;
  b_row_version: number;
}
export interface SuppressionRow {
  hash: string;
  reason: string;
  created_at_utc: string;
}
export interface ImportStaged {
  ok: true;
  batch_uuid: string;
  total: number;
  pending: number;
  errors: number;
  recognized_columns: string[];
}
export interface ImportStatus {
  batch_uuid: string;
  counts: Record<string, number>;
  issues: { row_number: number; status: string; message: string }[];
}
export interface OutboxRow {
  uuid: string;
  site: string | null;
  to_address: string;
  subject: string;
  template_code: string | null;
  status: string;
  attempts: number;
  last_error: string | null;
  is_test: boolean;
  created_at_utc: string;
  sent_at_utc: string | null;
}
