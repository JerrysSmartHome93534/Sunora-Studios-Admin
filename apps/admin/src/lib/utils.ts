import type { ClassValue } from 'svelte/elements';

/** Join class names; understands strings, arrays and `{name: bool}` objects, skips empty values. */
export function cn(...parts: (ClassValue | boolean | null)[]): string {
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === true) continue;
    if (typeof p === 'string') out.push(p);
    else if (Array.isArray(p)) {
      const inner = cn(...p);
      if (inner) out.push(inner);
    } else if (typeof p === 'object') for (const [k, on] of Object.entries(p)) if (on) out.push(k);
  }
  return out.join(' ');
}
