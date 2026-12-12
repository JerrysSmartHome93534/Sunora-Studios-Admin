import { goto } from '$app/navigation';

/**
 * True when the URL carries `?new=1` (the nav panel's Create buttons); the flag is then removed from the address bar
 * so a reload or Back does not open the create dialog again. A replacing router navigation rather than raw
 * history.replaceState, so page.url (which later links are built from) loses the flag too.
 */
export function takeCreateFlag(url: { readonly href: string }): boolean {
  const withoutFlag = new URL(url.href);
  if (withoutFlag.searchParams.get('new') !== '1') return false;
  withoutFlag.searchParams.delete('new');
  void goto(withoutFlag, { replace: true, reset: false });
  return true;
}
