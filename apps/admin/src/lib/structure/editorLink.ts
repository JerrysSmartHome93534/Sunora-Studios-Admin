// Where a content item opens for editing: pages at /pages?item=<uuid>, entries under their collection's Entries screen
// (/entries/<collection>/<uuid>). One function, so a change to the editor routes touches one line.
export function editorHref(kind: string | null | undefined, uuid: string, collection?: string | null): string {
  if (kind === 'entry' || collection) return `/entries/${collection || 'entry'}/${uuid}`;
  return `/pages?item=${encodeURIComponent(uuid)}`;
}
