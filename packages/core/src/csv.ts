/** RFC 4180: quoted fields, doubled quotes, commas and line breaks inside quotes. A leading BOM and blank lines are dropped. */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') (cell += '"', i++);
      else quoted = false;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') (row.push(cell), (cell = ''));
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else cell += ch;
  }
  if (cell !== '' || row.length) endRow();
  return rows;
}

/** LinkedIn's export starts with note lines: the header is the first row with First Name and URL. Without one the first row is the header. */
export function linkedinTable(rows: string[][]): { header: string[]; rows: string[][] } {
  const at = rows.findIndex((r) => r.includes('First Name') && r.includes('URL'));
  const i = at < 0 ? 0 : at;
  return { header: rows[i] ?? [], rows: rows.slice(i + 1) };
}

/** Rows as objects keyed by trimmed header; short rows are padded with ''. */
export function csvObjects(header: string[], rows: string[][]): Record<string, string>[] {
  const keys = header.map((h) => h.trim());
  return rows.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}
