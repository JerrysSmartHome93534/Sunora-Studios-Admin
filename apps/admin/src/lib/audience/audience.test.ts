import { describe, expect, it } from 'vitest';
import { csvPreview, csvProblem, mapHeader } from './csv.ts';
import { eraseConfirmed, erasePhrase } from './contacts.ts';
import { blankField, checkDrafts, draftsValid, effectiveMax, fromSpec, nameFromLabel, toSpec, type FieldDraft } from './forms.ts';

describe('csv preview', () => {
  const csv = 'Name,Email Address,Job Title,Shoe size\nAda Lovelace,ada@example.org,Engineer,9\nGrace Hopper,grace@example.org,Admiral,8\n';
  it('maps headers the way the Worker does and ignores the rest', () => {
    expect(mapHeader(['Full Name', 'E-mail', 'Mobile', 'Whatever'])).toEqual([
      { column: 'Full Name', field: 'name' },
      { column: 'E-mail', field: 'email' },
      { column: 'Mobile', field: 'phone' },
      { column: 'Whatever', field: null },
    ]);
  });
  it('previews the first rows and counts all of them', () => {
    const p = csvPreview(csv, 'generic', 1);
    expect(p.recognized).toEqual(['name', 'email', 'position']);
    expect(p.rows).toEqual([['Ada Lovelace', 'ada@example.org', 'Engineer', '9']]);
    expect(p.total).toBe(2);
    expect(csvProblem(csv, p)).toBeNull();
  });
  it('LinkedIn exports start with note lines', () => {
    const li = 'Notes:\n"some note"\n\nFirst Name,Last Name,URL,Email Address,Company,Position,Connected On\nAda,Lovelace,https://www.linkedin.com/in/ada,,Analytical,Engineer,01 Jan 2026\n';
    const p = csvPreview(li, 'linkedin');
    expect(p.total).toBe(1);
    expect(p.recognized).toContain('linkedin');
  });
  it('names the problem the Worker would refuse', () => {
    expect(csvProblem('a,b\n1,2\n', csvPreview('a,b\n1,2\n', 'generic'))).toBe('no_columns');
    expect(csvProblem('name\n', csvPreview('name\n', 'generic'))).toBe('no_rows');
    const big = `name\n${Array.from({ length: 2001 }, (_, i) => `n${i}`).join('\n')}\n`;
    expect(csvProblem(big, csvPreview(big, 'generic'))).toBe('too_many_rows');
    expect(csvProblem('x'.repeat(2 * 1024 * 1024 + 1), csvPreview('name\nx', 'generic'))).toBe('too_large');
  });
});

describe('erase confirmation', () => {
  it('asks for the name, else the first identity, else ERASE', () => {
    expect(erasePhrase({ display_name: ' Ada ', identities: [] })).toBe('Ada');
    expect(erasePhrase({ display_name: '', identities: [{ channel: 'email', normalized: 'a@b.co' }] })).toBe('a@b.co');
    expect(erasePhrase({ display_name: '', identities: [] })).toBe('ERASE');
  });
  it('compares ignoring case and edge spaces only', () => {
    expect(eraseConfirmed('  ada ', 'Ada')).toBe(true);
    expect(eraseConfirmed('Ad', 'Ada')).toBe(false);
    expect(eraseConfirmed('', '')).toBe(false);
  });
});

describe('form builder', () => {
  const mk = (o: Partial<FieldDraft>): FieldDraft => ({ ...blankField(), name: 'x', label: { en: 'X' }, ...o });
  it('turns a label into a field name the Worker accepts', () => {
    expect(nameFromLabel('Your name')).toBe('your_name');
    expect(nameFromLabel('Café & crème')).toBe('cafe_creme');
    expect(nameFromLabel('2 guests')).toBe('f_2_guests');
    expect(nameFromLabel('???')).toBe('');
    expect(nameFromLabel('a'.repeat(60))).toHaveLength(40);
  });
  it('round-trips to the Worker spec', () => {
    const d = mk({ name: 'topic', type: 'select', required: true, maxLength: '50', options: [{ value: 'a', label: { en: 'A', es: '' } }, { value: 'b', label: {} }] });
    const spec = toSpec(d);
    expect(spec).toEqual({ name: 'topic', type: 'select', label_json: { en: 'X' }, required: true, max_length: 50, options: [{ value: 'a', label_json: { en: 'A' } }, { value: 'b' }] });
    expect(toSpec(fromSpec(spec))).toEqual(spec);
    expect(toSpec(mk({ type: 'checkbox', maxLength: '5' })).max_length).toBeUndefined();
  });
  it('finds every problem before the Worker does', () => {
    const a = mk({ id: 'a', name: '' });
    const b = mk({ id: 'b', name: 'Bad Name' });
    const c = mk({ id: 'c', name: 'dup' });
    const d = mk({ id: 'd', name: 'dup', label: {} });
    const e = mk({ id: 'e', name: 'email', type: 'text' });
    const f = mk({ id: 'f', name: 'message', type: 'textarea', maxLength: '30000' });
    const g = mk({ id: 'g', name: 'pick', type: 'select', options: [{ value: '', label: {} }] });
    const h = mk({ id: 'h', name: 'pick2', type: 'select', options: [{ value: 'a', label: {} }, { value: 'a', label: {} }] });
    const i = mk({ id: 'i', name: 'len', maxLength: '0' });
    const r = checkDrafts([a, b, c, d, e, f, g, h, i], 'en').byId;
    expect(r.a).toEqual(['name_required']);
    expect(r.b).toEqual(['name_invalid']);
    expect(r.c).toEqual(['name_taken']);
    expect(r.d).toEqual(['name_taken', 'label_required']);
    expect(r.e).toEqual(['email_type']);
    expect(r.f).toEqual(['max_invalid']);
    expect(r.g).toEqual(['option_empty']);
    expect(r.h).toEqual(['option_duplicate']);
    expect(r.i).toEqual(['max_invalid']);
    expect(checkDrafts([mk({ name: 'message', maxLength: '20001' })], 'en').byId).toBeTruthy();
    expect(draftsValid([], 'en')).toBe(false);
    expect(draftsValid([mk({ name: 'ok' })], 'en')).toBe(true);
    expect(draftsValid([mk({ name: 'ok' })], 'es')).toBe(false);
  });
  it('column fields cap the length', () => {
    expect(checkDrafts([mk({ id: 'm', name: 'name', maxLength: '300' })], 'en').byId.m).toEqual(['max_column']);
    expect(effectiveMax({ name: 'name', type: 'text', maxLength: '' })).toBe(200);
    expect(effectiveMax({ name: 'note', type: 'textarea', maxLength: '' })).toBe(5000);
    expect(effectiveMax({ name: 'ok', type: 'checkbox', maxLength: '' })).toBeNull();
  });
});
