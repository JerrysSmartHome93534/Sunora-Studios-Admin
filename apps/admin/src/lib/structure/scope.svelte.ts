// The site and content language a structure screen works on. The header's choice wins; with "all sites" the first site
// is used (tags, menus, snippets, redirects and settings belong to one site), and the screen says so.
import { context } from '#lib/stores/context.svelte.ts';
import { session } from '#lib/stores/session.svelte.ts';

class Scope {
  get sites() {
    return session.data?.sites ?? [];
  }
  get site(): string {
    return context.site || this.sites[0]?.site_code || '';
  }
  get locales(): string[] {
    return this.sites.find((s) => s.site_code === this.site)?.locales ?? [];
  }
  get locale(): string {
    if (context.locale && this.locales.includes(context.locale)) return context.locale;
    return this.sites.find((s) => s.site_code === this.site)?.default_locale ?? this.locales[0] ?? '';
  }
  get ready(): boolean {
    return !!this.site && !!this.locale;
  }
  /** A stable string that changes when the site or language changes: depend on it to reload. */
  get key(): string {
    return `${this.site}|${this.locale}`;
  }
}
export const scope = new Scope();
