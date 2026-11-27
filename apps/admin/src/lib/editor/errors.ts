// API error code -> a sentence for the editor. Codes come from packages/admin-core/src/modules/content.
import { ApiError, NetworkError, StaleRowVersionError } from '../api.ts';
import { m, t } from '../i18n.ts';

const KNOWN = ['stale_row_version', 'path_taken', 'has_children', 'parent_kind_not_allowed', 'parent_other_site_or_locale', 'parent_cycle', 'parent_in_trash', 'home_fixed', 'home_exists', 'home_not_copyable', 'diff_required', 'not_ready', 'nothing_to_publish', 'not_published', 'schedule_in_past', 'unpublish_before_publish', 'in_trash', 'invalid', 'translation_exists', 'too_many_children', 'human_only', 'unknown_sibling', 'invalid_parent', 'kind_mismatch'] as const;

export function errorCode(e: unknown): string {
  if (e instanceof StaleRowVersionError) return 'stale_row_version';
  if (e instanceof ApiError) return e.code;
  if (e instanceof NetworkError) return 'network';
  return 'unknown';
}

/** A readable sentence for an API failure. Unknown codes still show the code. */
export function errorText(e: unknown): string {
  const code = errorCode(e);
  if ((KNOWN as readonly string[]).includes(code)) return t(`ed_err_${code}`);
  if (code === 'network') return m.ed_err_network();
  if (e instanceof ApiError && e.status === 422 && e.body && typeof e.body === 'object' && 'issues' in e.body) {
    const issues = (e.body as { issues: { path: string; message: string }[] }).issues;
    return m.ed_err_issues({ list: issues.slice(0, 3).map((i) => `${i.path}: ${i.message}`).join('; ') });
  }
  return m.ed_err_generic({ code });
}
