// Small helpers for the contacts screens.
export interface ErasableContact {
  display_name: string;
  identities: { channel: string; normalized: string }[];
}
/** The exact text a person types to confirm erasing a contact: their name, else their first identity, else ERASE. */
export function erasePhrase(c: ErasableContact): string {
  return c.display_name.trim() || c.identities[0]?.normalized || 'ERASE';
}
/** Case does not matter, surrounding spaces do not matter, anything else must match. */
export const eraseConfirmed = (typed: string, phrase: string): boolean => typed.trim().toLowerCase() === phrase.trim().toLowerCase() && phrase.trim() !== '';

/** `Ada Lovelace` / `ada@x.org` -> a short heading for lists. */
export const contactTitle = (name: string, email: string | null | undefined, fallback: string): string => name.trim() || email || fallback;

export const CHANNELS = ['email', 'instagram', 'linkedin', 'tiktok', 'phone', 'website'] as const;
export const LIFECYCLES = ['subscriber', 'lead', 'client', 'collaborator', 'fan', 'press', 'other'] as const;
export const SUPPRESSION_REASONS = ['unsubscribe', 'bounce', 'complaint', 'manual'] as const;
