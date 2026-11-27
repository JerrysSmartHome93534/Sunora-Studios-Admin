// Interface language. Messages live in messages/{en,es}.json and compile to typed functions (src/lib/paraglide, generated).
// Section labels and help are stored as keys in sections.ts, so `t(key)` looks a message up by name.
import { m } from './paraglide/messages.js';
import { getLocale, locales, setLocale, type Locale } from './paraglide/runtime.js';

type Fn = (params?: Record<string, string | number>) => string;

/** Look a message up by key (for keys held as data, such as section labels). An unknown key shows itself, never throws. */
export function t(key: string, params?: Record<string, string | number>): string {
  const fn = (m as unknown as Record<string, Fn | undefined>)[key];
  return fn ? fn(params) : key;
}

export { m, getLocale, locales };
export type { Locale };

/** Switch the interface language. It is remembered (localStorage) and the page reloads so every string re-renders. */
export function setInterfaceLocale(locale: Locale): void {
  if (locale !== getLocale()) void setLocale(locale);
}
