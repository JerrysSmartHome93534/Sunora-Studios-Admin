import { expect, it } from 'vitest';
import { importRows } from '../../packages/admin-core/src/modules/audience/contacts.ts';
import { csvPreview } from '../../apps/admin/src/lib/audience/csv.ts';

// The preview on the contacts screen and the Worker's import must read the same columns.
const samples = [
  ['generic', 'Full Name,E-mail,Mobile,Website,Organization,Title,Nope\nAda,ada@example.org,+15551234567,ada.example.org,Analytical,Engineer,x\n'],
  ['linkedin', 'Notes:\n"a note"\n\nFirst Name,Last Name,URL,Email Address,Company,Position,Connected On\nAda,Lovelace,https://www.linkedin.com/in/ada,,Analytical,Engineer,01 Jan 2026\n'],
  ['generic', 'given name,surname,instagram,tiktok,linkedin url,phone number\nA,B,@a,@b,https://linkedin.com/in/x,555\n'],
] as const;

it.each(samples)('%s: same recognised columns and row count as the Worker', (format, csv) => {
  const server = importRows(csv, format);
  const client = csvPreview(csv, format);
  expect([...client.recognized].sort()).toEqual([...server.recognized].sort());
  expect(client.total).toBe(server.payloads.length);
});
