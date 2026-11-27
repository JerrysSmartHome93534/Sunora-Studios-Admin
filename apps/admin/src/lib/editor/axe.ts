// axe-core on the preview. Imported only when the checks panel runs it (never in the first-load bundle).
// axe must run inside the document's own window (it checks nodes with `instanceof window.Node`), and the preview frame
// runs no scripts. So the rendered preview is copied into a short-lived, off-screen frame that loads axe-core from
// this origin (allowed by the admin CSP), axe runs there, and the frame is removed.
import type { AxeResults, RunOptions } from 'axe-core';
import axeUrl from 'axe-core/axe.min.js?url';

export interface AxeFinding {
  id: string;
  impact: string;
  help: string;
  nodes: number;
}

const OPTIONS: RunOptions = { resultTypes: ['violations'], rules: { region: { enabled: false } } };
const TIMEOUT_MS = 20_000;

export async function runAxe(doc: Document): Promise<AxeFinding[]> {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin allow-scripts');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.title = 'axe';
  Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: `${doc.documentElement.clientWidth || 1024}px`, height: '900px', border: '0' });
  const script = `<script src="${new URL(axeUrl, location.href).href}"></script>`;
  frame.srcdoc = `<!doctype html>${doc.documentElement.outerHTML.replace(/<\/body>/i, `${script}</body>`)}`;
  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('axe-core did not load')), TIMEOUT_MS);
      frame.addEventListener('load', () => (clearTimeout(t), resolve()), { once: true });
      document.body.append(frame);
    });
    const w = frame.contentWindow as (Window & { axe?: { run: (ctx: Document, o: RunOptions) => Promise<AxeResults> } }) | null;
    if (!w?.axe || !frame.contentDocument) throw new Error('axe-core did not load');
    const r = await w.axe.run(frame.contentDocument, OPTIONS);
    return r.violations.map((v) => ({ id: v.id, impact: v.impact ?? 'minor', help: v.help, nodes: v.nodes.length }));
  } finally {
    frame.remove();
  }
}
