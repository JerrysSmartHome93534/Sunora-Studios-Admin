// Which site and content language the screens work on. The URL (?site=&locale=) is the source of truth so a link keeps it;
// this store mirrors it for components. Empty site = all sites (multi-site projects only).
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { session } from './session.svelte.ts';
import { withScope } from './scope.ts';

class Context {
  site = $state('');
  locale = $state('');

  /** Read ?site= and ?locale= from the current URL. */
  syncFromUrl(url: { searchParams: { get(name: string): string | null } }): void {
    this.site = url.searchParams.get('site') ?? '';
    this.locale = url.searchParams.get('locale') ?? '';
  }

  /** Locales offered for the chosen site (all sites: the union). */
  get locales(): string[] {
    const sites = session.data?.sites ?? [];
    const pick = this.site ? sites.filter((s) => s.site_code === this.site) : sites;
    return [...new Set(pick.flatMap((s) => s.locales))];
  }

  /** `path` with the current ?site= and ?locale= carried along. */
  href(path: string): string {
    return withScope(path, this.site, this.locale);
  }

  private async setParam(key: 'site' | 'locale', value: string): Promise<void> {
    const url = new URL(page.url.href);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    if (key === 'site' && this.locale && value && !(session.data?.sites.find((s) => s.site_code === value)?.locales ?? []).includes(this.locale)) url.searchParams.delete('locale');
    await goto(url, { replace: true, reset: false });
  }
  setSite = (value: string) => this.setParam('site', value);
  setLocale = (value: string) => this.setParam('locale', value);
}
export const context = new Context();
