// Form builder model: the editable draft of a field list, and its conversion to and from the Worker's field spec
// (packages/admin-core/src/modules/audience/forms.ts). The Worker validates again; this keeps people from hitting its errors.
export const FIELD_TYPES = ['text', 'email', 'textarea', 'select', 'checkbox'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
const NAME = /^[a-z][a-z0-9_]{0,39}$/;
/** Fields with these names fill the message's own columns (name, email, text); the rest are kept as extra answers. */
export const COLUMN_FIELDS: Record<string, number> = { name: 200, email: 320, message: 20000 };
export const DEFAULT_MAX: Record<FieldType, number> = { text: 200, email: 320, textarea: 5000, select: 200, checkbox: 0 };

export type Labels = Record<string, string>;
export interface OptionDraft {
  value: string;
  label: Labels;
}
export interface FieldDraft {
  /** Stable key for the list while editing. */
  id: string;
  name: string;
  type: FieldType;
  label: Labels;
  required: boolean;
  /** Text box: empty means "use the default". */
  maxLength: string;
  options: OptionDraft[];
}
export interface FieldSpecLike {
  name: string;
  type: FieldType;
  label_json: Labels;
  required?: boolean;
  max_length?: number;
  options?: { value: string; label_json?: Labels }[];
}

let n = 0;
export const newId = (): string => `f${Date.now().toString(36)}${(n++).toString(36)}`;

/** `Your name` -> `your_name`: a field name the Worker accepts. */
export function nameFromLabel(label: string): string {
  const base = label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const s = /^[a-z]/.test(base) ? base : base ? `f_${base}` : '';
  return s.slice(0, 40).replace(/_+$/, '');
}

export const blankField = (type: FieldType = 'text'): FieldDraft => ({ id: newId(), name: '', type, label: {}, required: false, maxLength: '', options: type === 'select' ? [{ value: '', label: {} }] : [] });

export function fromSpec(f: FieldSpecLike): FieldDraft {
  return { id: newId(), name: f.name, type: f.type, label: { ...f.label_json }, required: f.required === true, maxLength: f.max_length ? String(f.max_length) : '', options: (f.options ?? []).map((o) => ({ value: o.value, label: { ...(o.label_json ?? {}) } })) };
}

const clean = (l: Labels): Labels => Object.fromEntries(Object.entries(l).filter(([, v]) => v.trim() !== '').map(([k, v]) => [k, v.trim()]));

export function toSpec(d: FieldDraft): FieldSpecLike {
  const spec: FieldSpecLike = { name: d.name, type: d.type, label_json: clean(d.label), required: d.required };
  if (d.type !== 'checkbox' && d.maxLength.trim() !== '') spec.max_length = Number(d.maxLength);
  if (d.type === 'select') spec.options = d.options.map((o) => ({ value: o.value.trim(), ...(Object.keys(clean(o.label)).length ? { label_json: clean(o.label) } : {}) }));
  return spec;
}

export type FieldProblem = 'name_required' | 'name_invalid' | 'name_taken' | 'label_required' | 'email_type' | 'max_invalid' | 'max_column' | 'options_required' | 'option_empty' | 'option_duplicate';
/** Problems per draft id (empty array = fine). `defaultLocale` is the language every label must have. */
export function checkDrafts(drafts: FieldDraft[], defaultLocale: string): { byId: Record<string, FieldProblem[]>; listEmpty: boolean; tooMany: boolean } {
  const byId: Record<string, FieldProblem[]> = {};
  const seen = new Map<string, number>();
  for (const d of drafts) seen.set(d.name, (seen.get(d.name) ?? 0) + 1);
  for (const d of drafts) {
    const p: FieldProblem[] = [];
    if (!d.name) p.push('name_required');
    else if (!NAME.test(d.name)) p.push('name_invalid');
    else if ((seen.get(d.name) ?? 0) > 1) p.push('name_taken');
    if (!(d.label[defaultLocale] ?? '').trim()) p.push('label_required');
    if (d.name === 'email' && d.type !== 'email') p.push('email_type');
    if (d.type !== 'checkbox' && d.maxLength.trim() !== '') {
      const v = Number(d.maxLength);
      if (!Number.isInteger(v) || v < 1 || v > 20000) p.push('max_invalid');
      else if (COLUMN_FIELDS[d.name] !== undefined && v > COLUMN_FIELDS[d.name]!) p.push('max_column');
    }
    if (d.type === 'select') {
      if (!d.options.length) p.push('options_required');
      else if (d.options.some((o) => !o.value.trim())) p.push('option_empty');
      else if (new Set(d.options.map((o) => o.value.trim())).size !== d.options.length) p.push('option_duplicate');
    }
    byId[d.id] = p;
  }
  return { byId, listEmpty: drafts.length === 0, tooMany: drafts.length > 30 };
}
export const draftsValid = (drafts: FieldDraft[], defaultLocale: string): boolean => {
  const c = checkDrafts(drafts, defaultLocale);
  return !c.listEmpty && !c.tooMany && Object.values(c.byId).every((p) => p.length === 0);
};

/** The label to show for a locale, falling back to the first language that has one, then the field name. */
export const labelFor = (labels: Labels, locale: string, fallback: string): string => labels[locale] || Object.values(labels).find(Boolean) || fallback;

/** Effective length limit shown in the builder. */
export function effectiveMax(d: Pick<FieldDraft, 'name' | 'type' | 'maxLength'>): number | null {
  if (d.type === 'checkbox') return null;
  const own = d.maxLength.trim() === '' ? DEFAULT_MAX[d.type] : Number(d.maxLength);
  return Math.min(own, COLUMN_FIELDS[d.name] ?? Infinity);
}
