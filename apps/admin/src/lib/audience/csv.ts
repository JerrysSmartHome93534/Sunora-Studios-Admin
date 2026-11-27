// What the contacts import screen shows before anything is saved: which columns are recognised and the first rows.
// The same column names the Worker accepts (packages/admin-core/src/modules/audience/contacts.ts HEADER_ALIASES;
// tools/test/audience-csv.test.ts keeps the two in step). The Worker stays the judge: this is only the preview.
import { linkedinTable, parseCsv } from '@tpl/core/csv';

export const IMPORT_MAX_ROWS = 2000;
export const IMPORT_MAX_BYTES = 2 * 1024 * 1024;
export type ImportFormat = 'linkedin' | 'generic';

export const HEADER_ALIASES: Record<string, string> = {
  name: 'name', fullname: 'name', displayname: 'name', firstname: 'first', givenname: 'first', lastname: 'last', surname: 'last', familyname: 'last',
  email: 'email', emailaddress: 'email', mail: 'email', url: 'linkedin', linkedin: 'linkedin', linkedinurl: 'linkedin', profileurl: 'linkedin',
  instagram: 'instagram', tiktok: 'tiktok', phone: 'phone', phonenumber: 'phone', mobile: 'phone', website: 'website',
  company: 'company', organization: 'company', position: 'position', title: 'position', jobtitle: 'position', connectedon: 'connected_on',
};

export interface ColumnMap {
  column: string;
  /** The contact field the column fills, or null when the column is ignored. */
  field: string | null;
}
export const mapHeader = (header: string[]): ColumnMap[] => header.map((column) => ({ column, field: HEADER_ALIASES[column.toLowerCase().replace(/[^a-z0-9]/g, '')] ?? null }));

export interface CsvPreview {
  columns: ColumnMap[];
  recognized: string[];
  rows: string[][];
  total: number;
}
export function csvPreview(csv: string, format: ImportFormat, maxRows = 5): CsvPreview {
  const all = parseCsv(csv);
  const table = format === 'linkedin' ? linkedinTable(all) : { header: all[0] ?? [], rows: all.slice(1) };
  const columns = mapHeader(table.header);
  return { columns, recognized: [...new Set(columns.map((c) => c.field).filter((f): f is string => !!f))], rows: table.rows.slice(0, maxRows), total: table.rows.length };
}

export type CsvProblem = 'too_large' | 'no_columns' | 'no_rows' | 'too_many_rows';
/** The reason the Worker would refuse this file, found before the upload. */
export function csvProblem(csv: string, p: CsvPreview): CsvProblem | null {
  if (csv.length > IMPORT_MAX_BYTES) return 'too_large';
  if (!p.recognized.length) return 'no_columns';
  if (!p.total) return 'no_rows';
  return p.total > IMPORT_MAX_ROWS ? 'too_many_rows' : null;
}
