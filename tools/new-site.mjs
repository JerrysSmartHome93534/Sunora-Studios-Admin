#!/usr/bin/env node
// Create a new site from this template: copy the _tpl_admin folder (leaving out machine state and secrets), fill the
// project name and id, and CLONE the template repo into <dest>/01_git_repo at the release tag v<template.version>.
// The clone keeps the template's history and a `template` remote, so later template releases arrive with
// `git fetch template && git merge v<next>` (docs/UPGRADING.md).
// Usage: node tools/new-site.mjs <name> <dest> [--config <file>] [--title "<Display Name>"] [--ref <tag|commit>] [--force-no]
//   <name>     project name; the id is its lowercase a-z0-9- form (demo_site -> demo-site)
//   --config   start from this config instead of the template's site.config.jsonc
//   --title    display name for `[PROJECT NAME]` and project.name (default: <name> in Title Case)
//   --ref      clone this template ref instead of the release tag (testing an unreleased template)
//   --force-no accepted and ignored: a non-empty <dest> is always refused
// Left out: node_modules, .wrangler, .dev-access, .dev.vars, *.log, 13_secrets/* (not README.md), 04_development/run_*,
// 07_testing/evidence|reports/*, 08_versions/v*, 09_backups/* , 06_build_temp/*, 01_git_repo/.git (READMEs and .gitkeep stay), build output.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync, statSync, chmodSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const TEMPLATE_ROOT = resolve(here, '../..');
const TRAILERS = 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\nClaude-Session: https://claude.ai/code/session_01SmYBQc2YVaY9s1L54wocav';
const KEEP = (name) => name === 'README.md' || name === '.gitkeep';
const TEXT_EXT = /\.(md|jsonc|yaml|yml|txt|mdc)$/;

/** True when the template path (posix, relative to the template root) is left out of the copy. */
export function excluded(rel, isDir) {
  const parts = rel.split('/');
  const name = parts[parts.length - 1];
  if (parts.some((p) => ['node_modules', '.wrangler', '.dev-access', '.svelte-kit', 'test-results'].includes(p))) return true;
  if (name === '.dev.vars' || name.endsWith('.log')) return true;
  if (rel === '01_git_repo/.git') return true;
  if (/^01_git_repo\/apps\/[^/]+\/build$/.test(rel) || rel === '01_git_repo/dist') return true;
  if (parts[0] === '13_secrets' && parts.length > 1) return isDir || !KEEP(name);
  if (parts[0] === '04_development' && parts.length === 2 && name.startsWith('run_')) return true;
  if (parts[0] === '08_versions' && parts.length === 2 && /^v/.test(name)) return true;
  if (parts[0] === '07_testing' && (parts[1] === 'evidence' || parts[1] === 'reports') && parts.length > 2) return isDir || !KEEP(name);
  if (parts[0] === '09_backups' && parts.length > 1) return isDir ? !(parts.length === 2 && name === 'db') : !KEEP(name);
  if (parts[0] === '06_build_temp' && parts.length > 1) return isDir || !KEEP(name);
  return false;
}

function copyTree(src, dest, root = src, counts = { files: 0 }, skip = () => false) {
  mkdirSync(dest, { recursive: true });
  for (const e of readdirSync(src, { withFileTypes: true })) {
    const rel = relative(root, join(src, e.name)).split(sep).join('/');
    if (excluded(rel, e.isDirectory()) || skip(rel)) continue;
    const to = join(dest, e.name);
    if (e.isDirectory()) copyTree(join(src, e.name), to, root, counts, skip);
    else if (e.isFile()) { copyFileSync(join(src, e.name), to); chmodSync(to, statSync(join(src, e.name)).mode); counts.files++; }
    // symlinks are never copied
  }
  return counts;
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const title = (s) => s.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

/** Fill the project block and the resource names that derive from the project id. Everything else stays REPLACE_ME. */
export function fillConfig(text, id, name) {
  const under = id.replaceAll('-', '_');
  let out = text.replace(/("project"\s*:\s*\{[^}]*?"id"\s*:\s*)"[^"]*"/s, `$1"${id}"`).replace(/("project"\s*:\s*\{[^}]*?"name"\s*:\s*)"[^"]*"/s, `$1"${name}"`);
  out = out.replaceAll('REPLACE_ME_visits', `${under}_visits`).replace(/"REPLACE_ME-(admin|site|media|claude)"/g, `"${id}-$1"`);
  return out;
}

export function newSite({ name, dest, config = null, titleText = null, ref = null }) {
  const d = resolve(dest);
  if (existsSync(d) && readdirSync(d).length > 0) throw new Error(`refusing: ${d} exists and is not empty`);
  const id = slug(name);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`bad project name: ${name}`);
  const display = titleText ?? title(name);
  const tplRepo = join(TEMPLATE_ROOT, '01_git_repo');
  const tplConfig = readFileSync(join(TEMPLATE_ROOT, 'site.config.jsonc'), 'utf8');
  const version = /"template"\s*:\s*\{[^}]*"version"\s*:\s*"([^"]+)"/s.exec(tplConfig)?.[1] ?? 'unknown';
  const start = ref ?? `v${version}`;
  let sha;
  try {
    sha = execFileSync('git', ['-C', tplRepo, 'rev-parse', '--short', '--verify', '--quiet', `${start}^{commit}`], { encoding: 'utf8' }).trim();
  } catch {
    throw new Error(`template ref ${start} not found in ${tplRepo}: tag the release first (docs/UPGRADING.md "Release the template") or pass --ref`);
  }
  // Everything but the repo is copied; the repo is cloned below so it shares the template's history.
  const counts = copyTree(TEMPLATE_ROOT, d, TEMPLATE_ROOT, { files: 0 }, (rel) => rel === '01_git_repo');

  // git: clone at the release, `template` remote, one local branch `main` starting at the tag
  const repo = join(d, '01_git_repo');
  execFileSync('git', ['clone', '-q', '--no-checkout', '--origin', 'template', tplRepo, repo]);
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  git('checkout', '-q', '-b', 'main', sha);
  for (const b of git('for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').filter((x) => x && x !== 'main')) git('branch', '-q', '-D', b);
  counts.files += git('ls-files').split('\n').filter(Boolean).length;

  // text rewrites
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const f = join(dir, e.name);
      if (e.isDirectory()) { if (!['node_modules', '.git', '.wrangler'].includes(e.name)) walk(f); }
      else if (e.isFile() && TEXT_EXT.test(e.name) && statSync(f).size < 1_000_000) {
        const t = readFileSync(f, 'utf8');
        if (t.includes('[PROJECT NAME]')) writeFileSync(f, t.replaceAll('[PROJECT NAME]', display));
      }
    }
  };
  walk(d);
  const cfgText = config ? readFileSync(resolve(config), 'utf8') : tplConfig;
  writeFileSync(join(d, 'site.config.jsonc'), config ? cfgText : fillConfig(cfgText, id, display));
  mkdirSync(join(d, '.claude'), { recursive: true });
  writeFileSync(join(d, '.claude/.tpl_version'), `template=_tpl_admin version=${version} created=${new Date().toISOString().slice(0, 10)} from=${start}@${sha}\n`);

  // The site's first own commit (only when the rename touched files inside the repo).
  git('add', '-A');
  if (git('status', '--porcelain').trim()) git('commit', '-q', '-m', `chore: new site ${id} from _tpl_admin ${start} (${sha})\n\n${TRAILERS}`);
  return { dest: d, id, display, files: counts.files, commit: git('rev-parse', '--short', 'HEAD').trim() };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const argv = process.argv.slice(2);
    const flag = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : null);
    const pos = argv.filter((a, i) => !a.startsWith('--') && !['--config', '--title', '--ref'].includes(argv[i - 1]));
    if (pos.length !== 2) throw new Error('usage: new-site.mjs <name> <dest> [--config <file>] [--title "<Name>"] [--ref <tag|commit>] [--force-no]');
    const r = newSite({ name: pos[0], dest: pos[1], config: flag('--config'), titleText: flag('--title'), ref: flag('--ref') });
    console.log(`new-site: ${r.files} files -> ${r.dest} (project id ${r.id}, repo at ${r.commit}, remote "template")`);
    console.log(`
Next steps (in ${basename(r.dest)}):
  1. Fill every REPLACE_ME in site.config.jsonc (account, domains, emails).
  2. cd 01_git_repo && npm install --before=<today minus 14 days> --prefer-offline
  3. node tools/config-apply.mjs --config ../site.config.jsonc
  4. Local dev through tools/dev-up.sh; npm test && npm run check && npm run build
  5. tools/cf-setup.sh --dry-run --config ../site.config.jsonc   (read the plan)
  6. Jerry's go, then: CF_SETUP_APPROVED=<today> tools/cf-setup.sh --apply --config ../site.config.jsonc
  Adapting it: 01_git_repo/docs/ADAPTING.md. Taking later template releases: 01_git_repo/docs/UPGRADING.md.`);
  } catch (e) {
    console.error(`new-site: ${e.message}`);
    process.exit(1);
  }
}
