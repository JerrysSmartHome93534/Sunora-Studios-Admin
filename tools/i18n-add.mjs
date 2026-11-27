#!/usr/bin/env node
// Add interface messages to apps/admin/messages/{en,es}.json safely while several workers edit in parallel.
// Usage: node tools/i18n-add.mjs <file.json>
//   where <file.json> is {"en": {"key": "text", ...}, "es": {"key": "texto", ...}}.
// Takes an exclusive lock (mkdir-based, works on any filesystem), merges keys (existing keys with a different
// value are an error unless --force), writes sorted JSON, releases the lock, then recompiles Paraglide.
import { mkdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const msgDir = join(root, 'apps/admin/messages');
const lock = join(msgDir, '.lock');
const [input, flag] = process.argv.slice(2);
if (!input) {
  console.error('usage: node tools/i18n-add.mjs <file.json> [--force]');
  process.exit(2);
}
const add = JSON.parse(readFileSync(input, 'utf8'));

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
let got = false;
for (let i = 0; i < 300 && !got; i++) {
  try {
    mkdirSync(lock);
    got = true;
  } catch {
    sleep(100);
  }
}
if (!got) {
  console.error(`❌ could not lock ${lock} within 30 s (stale? remove it if no worker is running)`);
  process.exit(1);
}
try {
  for (const [locale, entries] of Object.entries(add)) {
    const file = join(msgDir, `${locale}.json`);
    const cur = JSON.parse(readFileSync(file, 'utf8'));
    for (const [k, v] of Object.entries(entries)) {
      if (k in cur && cur[k] !== v && flag !== '--force') throw new Error(`${locale}: key "${k}" exists with a different value`);
      cur[k] = v;
    }
    const sorted = Object.fromEntries(Object.entries(cur).sort(([a], [b]) => (a === '$schema' ? -1 : b === '$schema' ? 1 : a.localeCompare(b))));
    writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`);
  }
  const missing = Object.keys(add.en ?? {}).filter((k) => !(add.es && k in add.es));
  if (missing.length) console.warn(`⚠ no es text for: ${missing.join(', ')}`);
} finally {
  rmdirSync(lock);
}
execFileSync('npm', ['run', 'i18n', '-w', 'apps/admin'], { cwd: root, stdio: 'inherit' });
console.log('✅ messages merged and compiled');
