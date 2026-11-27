// One place that turns a failed call into a toast. Known server codes have their own wording (sx_err_<code>).
import { ApiError, NetworkError, SessionEndedError, StaleRowVersionError } from '#lib/api.ts';
import { m, t } from '#lib/i18n.ts';
import { toasts } from '#lib/stores/toast.svelte.ts';

export function errorText(e: unknown): string {
  if (e instanceof StaleRowVersionError) return m.sx_err_stale();
  if (e instanceof NetworkError) return m.sx_err_network();
  if (e instanceof ApiError) {
    const body = e.body as { issues?: { message?: string }[] } | null;
    const code = e.code === 'invalid' && body?.issues?.[0]?.message ? body.issues[0].message.split(':')[0]! : e.code;
    const key = `sx_err_${code.replace(/[^a-z0-9_]/gi, '_')}`;
    const text = t(key);
    return text === key ? m.sx_err_generic({ code }) : text;
  }
  return m.sx_err_generic({ code: 'unknown' });
}

/** Toast the failure (a signed-out session has its own banner). Returns true when it was a stale-version conflict. */
export function report(e: unknown): boolean {
  if (e instanceof SessionEndedError) return false;
  toasts.push(errorText(e), 'error', 8000);
  return e instanceof StaleRowVersionError;
}
