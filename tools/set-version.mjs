#!/usr/bin/env node
// Set the site version in every package.json at once (root + workspaces), then re-run config-apply so the Workers'
// VERSION var matches. The root package.json version is what the admin, the site footer and /health show.
//   node tools/set-version.mjs 1.2.0 [--config site.config.jsonc] [--demo]   (--demo for config/demo.site.config.jsonc)
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const packageFiles = () => [
  join(root, 'package.json'),
  ...['apps', 'packages', 'workers'].flatMap((d) =>
    readdirSync(join(root, d), { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(root, d, e.name, 'package.json'))).map((e) => join(root, d, e.name, 'package.json')),
  ),
];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [v] = process.argv.slice(2);
  if (!/^\d+\.\d+\.\d+$/.test(v ?? '')) {
    console.error('usage: node tools/set-version.mjs <major.minor.patch> [--config <site.config.jsonc>]');
    process.exit(2);
  }
  for (const f of packageFiles()) {
    const p = JSON.parse(readFileSync(f, 'utf8'));
    p.version = v;
    writeFileSync(f, JSON.stringify(p, null, 2) + '\n');
  }
  execFileSync('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: root, stdio: 'inherit' });
  const i = process.argv.indexOf('--config');
  if (i > 0) execFileSync('node', [join(root, 'tools/config-apply.mjs'), '--config', process.argv[i + 1], ...(process.argv.includes('--demo') ? ['--demo'] : [])], { cwd: root, stdio: 'inherit' });
  console.log(`✅ version ${v} in ${packageFiles().length} package.json files${i > 0 ? ' and wrangler vars' : ' (run config-apply to update the Worker vars)'}`);
}
