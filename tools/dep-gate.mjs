#!/usr/bin/env node
// The dependency gate (standards/DEPENDENCIES.md) as a script, so every site can re-check its own packages.
//   node tools/dep-gate.mjs              full check: needs the npm registry for publish dates
//   node tools/dep-gate.mjs --offline    licence + exact pin + Svelte 5 only (no network)
//   node tools/dep-gate.mjs --suggest    also list the newest version of each direct dependency that passes the age rule
//   options: --min-age-days 14  --as-of YYYY-MM-DD  --log <file> (append the report)  --verbose (list licence exceptions)
// Checks, for every direct dependency of the root and each workspace:
//   1. licence permissive (or a recorded exception below); every other locked package too (dev-only tools may warn)
//   2. maintained: a release in the last 12 months
//   3. pinned exactly in package.json and matching package-lock.json; the pinned version at least N days old
//   4. a Svelte peer range, when the package declares one, allows Svelte 5
// Exit 1 on any FAIL. Registry reads only (`npm view`); nothing is installed or changed.
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export const PERMISSIVE = ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD', 'BlueOak-1.0.0', 'Unlicense', 'CC0-1.0', 'Python-2.0'];
/** Recorded exceptions: package -> why it is acceptable. Keep in step with standards/DEPENDENCIES.md. */
export const EXCEPTIONS = {
  'axe-core': 'MPL-2.0, used unmodified, admin preview only, never shipped to sites',
  lightningcss: 'MPL-2.0, Tailwind build tool, not shipped',
};
const EXCEPTION_PREFIXES = { 'lightningcss-': EXCEPTIONS.lightningcss, '@img/sharp-': 'LGPL-3.0 image binaries, optional wrangler dev dependency, not shipped' };

/** True when an SPDX expression is satisfied by the permissive list (OR: any side; AND: every part). */
export function licenceOk(expr) {
  if (!expr) return false;
  // `WITH <exception>` only adds permissions (e.g. Apache-2.0 WITH LLVM-exception), so it is dropped before matching.
  const s = String(expr).replace(/\s+WITH\s+[\w.-]+/g, '').replace(/[()]/g, ' ').trim();
  const ids = s.split(/\s+(?:OR|AND)\s+/);
  return / AND /.test(s) ? ids.every((i) => PERMISSIVE.includes(i.trim())) : ids.some((i) => PERMISSIVE.includes(i.trim()));
}
/** Licence from the installed package.json, for lockfile entries that lack one. */
const installedLicence = (name) => {
  const dir = join(root, 'node_modules', name);
  const f = join(dir, 'package.json');
  const declared = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')).license : null;
  if (declared) return declared;
  // No "license" field: read the first line of the LICENSE file (some packages ship only that).
  const file = existsSync(dir) ? readdirSync(dir).find((n) => /^licen[cs]e/i.test(n)) : undefined;
  const head = file ? readFileSync(join(dir, file), 'utf8').slice(0, 200) : '';
  return /^\s*MIT License/i.test(head) ? 'MIT' : /^\s*ISC License/i.test(head) ? 'ISC' : /Apache License,?\s+Version 2\.0/i.test(head) ? 'Apache-2.0' : null;
};
const exceptionFor = (name) => EXCEPTIONS[name] ?? Object.entries(EXCEPTION_PREFIXES).find(([p]) => name.startsWith(p))?.[1] ?? null;

/** Does a peer range allow Svelte 5? Covers the forms packages publish (^5, >=3, 5.x, ||-lists, *). */
export function allowsSvelte5(range) {
  if (!range || range.trim() === '*' || range.trim() === '') return true;
  return range.split('||').some((part) => {
    const p = part.trim();
    const lower = p.match(/>=?\s*(\d+)/);
    const upper = p.match(/<\s*(\d+)(?:\.(\d+))?/);
    if (/^[\^~]?\s*5(\.|$|\s)/.test(p) || /^5\.x/.test(p)) return true;
    if (lower && Number(lower[1]) <= 5) return !upper || Number(upper[1]) > 5 || (Number(upper[1]) === 5 && Number(upper[2] ?? 0) > 0);
    if (/^[\^~]?\s*(next|latest)$/.test(p)) return true;
    return false;
  });
}

const workspaceManifests = () => [
  join(root, 'package.json'),
  ...['apps', 'packages', 'workers'].flatMap((d) =>
    existsSync(join(root, d))
      ? readdirSync(join(root, d), { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(root, d, e.name, 'package.json'))).map((e) => join(root, d, e.name, 'package.json'))
      : [],
  ),
];

/** Direct dependencies across the repo: name -> { spec, where[] }. Workspace links (@tpl/*, "*") are skipped. */
export function directDeps() {
  const out = new Map();
  for (const f of workspaceManifests()) {
    const p = JSON.parse(readFileSync(f, 'utf8'));
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      for (const [name, spec] of Object.entries(p[field] ?? {})) {
        if (spec === '*' || spec.startsWith('workspace:') || spec.startsWith('file:')) continue;
        const e = out.get(name) ?? { spec, where: [] };
        e.where.push(`${p.name}${field === 'dependencies' ? '' : ' (dev)'}`);
        if (e.spec !== spec) e.conflict = `${e.spec} vs ${spec}`;
        out.set(name, e);
      }
    }
  }
  return out;
}

async function registryTimes(name) {
  const { stdout } = await run('npm', ['view', name, 'time', '--json'], { maxBuffer: 32 * 1024 * 1024, timeout: 60_000 });
  return JSON.parse(stdout);
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

const cmpVer = (a, b) => {
  const pa = a.split(/[.+-]/).map(Number), pb = b.split(/[.+-]/).map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
};

export async function gate({ offline = false, suggest = false, minAgeDays = 14, asOf = new Date() } = {}) {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const cutoff = new Date(asOf.getTime() - minAgeDays * 86_400_000);
  const yearAgo = new Date(asOf.getTime() - 365 * 86_400_000);
  const deps = [...directDeps().entries()].sort(([a], [b]) => a.localeCompare(b));
  const rows = await pool(deps, 8, async ([name, d]) => {
    const fails = [], notes = [];
    const locked = lock.packages[`node_modules/${name}`];
    const version = locked?.version ?? '?';
    if (d.conflict) fails.push(`declared differently across workspaces (${d.conflict})`);
    if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(d.spec)) fails.push(`not pinned exactly ("${d.spec}")`);
    else if (d.spec !== version) fails.push(`package.json ${d.spec} but lockfile ${version}`);
    const licence = locked?.license ?? installedLicence(name);
    if (!licenceOk(licence)) {
      const why = exceptionFor(name);
      if (why) notes.push(`exception: ${why}`);
      else fails.push(`licence ${licence ?? 'unknown'} not permissive`);
    }
    const manifest = join(root, 'node_modules', name, 'package.json');
    const peer = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')).peerDependencies?.svelte : undefined;
    if (peer !== undefined && !allowsSvelte5(peer)) fails.push(`Svelte peer "${peer}" excludes Svelte 5`);
    let published = null, latestRelease = null, newest = null, newMajor = null;
    if (!offline) {
      try {
        const t = await registryTimes(name);
        published = t[version] ? new Date(t[version]) : null;
        const stable = Object.entries(t).filter(([v]) => /^\d+\.\d+\.\d+$/.test(v));
        latestRelease = stable.reduce((m, [, at]) => (!m || new Date(at) > m ? new Date(at) : m), null);
        if (!published) fails.push(`no publish date for ${version}`);
        else if (published > cutoff) fails.push(`published ${published.toISOString().slice(0, 10)}, under ${minAgeDays} days old`);
        // @types/* follow their library and are rarely republished, so the maintained rule does not apply to them.
        if (latestRelease && latestRelease < yearAgo && !name.startsWith('@types/')) fails.push(`no release since ${latestRelease.toISOString().slice(0, 10)} (unmaintained?)`);
        if (suggest) {
          const ok = stable.filter(([, at]) => new Date(at) <= cutoff).map(([v]) => v).sort(cmpVer);
          const major = version.split('.')[0];
          const sameMajor = ok.filter((v) => v.split('.')[0] === major).at(-1);
          const any = ok.at(-1);
          if (sameMajor && cmpVer(sameMajor, version) > 0) newest = sameMajor;
          if (any && any.split('.')[0] !== major && cmpVer(any, version) > 0) newMajor = any;
        }
      } catch (e) {
        fails.push(`registry read failed: ${String(e.message ?? e).split('\n')[0]}`);
      }
    }
    return { name, version, licence, published, where: d.where, fails, notes, newest, newMajor };
  });

  // Every other locked package: licence only. Dev-only tools that are not permissive warn instead of failing.
  const directNames = new Set(deps.map(([n]) => n));
  const transitive = [];
  for (const [k, v] of Object.entries(lock.packages)) {
    if (!k.includes('node_modules/')) continue;
    const name = k.slice(k.lastIndexOf('node_modules/') + 13);
    if (directNames.has(name) || v.link || licenceOk(v.license ?? installedLicence(name))) continue;
    const why = exceptionFor(name);
    transitive.push({ name, version: v.version, licence: v.license ?? installedLicence(name) ?? 'unknown', level: why ? 'ok' : v.dev ? 'warn' : 'fail', why });
  }
  return { rows, transitive, cutoff };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const asOf = opt('--as-of') ? new Date(`${opt('--as-of')}T23:59:59Z`) : new Date();
  const minAgeDays = Number(opt('--min-age-days') ?? 14);
  const offline = argv.includes('--offline');
  const { rows, transitive, cutoff } = await gate({ offline, suggest: argv.includes('--suggest'), minAgeDays, asOf });
  const lines = [`# dep gate ${asOf.toISOString().slice(0, 10)}${offline ? ' (offline: licence, pin, Svelte only)' : ` (cutoff: published on or before ${cutoff.toISOString().slice(0, 10)})`}`];
  for (const r of rows) {
    const date = r.published ? r.published.toISOString().slice(0, 10) : '';
    lines.push(`${r.fails.length ? 'FAIL' : 'PASS'} ${r.name} ${r.version} ${date} ${r.licence ?? '?'}${r.fails.length ? ` — ${r.fails.join('; ')}` : ''}${r.notes.length ? ` (${r.notes.join('; ')})` : ''}${r.newest ? ` → update to ${r.newest}` : ''}${r.newMajor ? ` (new major ${r.newMajor} passes; upgrade on purpose)` : ''}`);
  }
  for (const t of transitive) if (t.level !== 'ok' || argv.includes('--verbose')) lines.push(`${t.level === 'fail' ? 'FAIL' : t.level === 'warn' ? 'WARN' : 'PASS'} (transitive) ${t.name} ${t.version} ${t.licence}${t.why ? ` (exception: ${t.why})` : t.level === 'warn' ? ' (dev-only tool, not shipped)' : ''}`);
  const failed = rows.filter((r) => r.fails.length).length + transitive.filter((t) => t.level === 'fail').length;
  const updates = rows.filter((r) => r.newest).length;
  lines.push(failed ? `❌ ${failed} package(s) fail the gate` : `✅ ${rows.length} direct dependencies pass${updates ? `; ${updates} can update within their major version` : ''}`);
  const report = lines.join('\n');
  console.log(report);
  if (opt('--log')) appendFileSync(opt('--log'), report + '\n');
  process.exit(failed ? 1 : 0);
}
