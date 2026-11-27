import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { excluded, fillConfig } from '../new-site.mjs';
import { repo, root, run, scratch } from './helpers-setup.ts';

const tmp = scratch('newsite');
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('new-site exclusions', () => {
  const cases: [string, boolean, boolean][] = [
    ['node_modules', true, true], ['01_git_repo/node_modules', true, true], ['01_git_repo/.wrangler/state', true, true], ['01_git_repo/.dev-access', true, true],
    ['01_git_repo/apps/site/.dev.vars', false, true], ['x/y.log', false, true], ['01_git_repo/.git', true, true], ['01_git_repo/.github', true, false],
    ['13_secrets/cf_purge_token', false, true], ['13_secrets/README.md', false, false], ['13_secrets/sub', true, true],
    ['04_development/run_2611', true, true], ['04_development/README.md', false, false],
    ['07_testing/evidence/shot.png', false, true], ['07_testing/evidence/README.md', false, false], ['07_testing/reports/r1.md', false, true],
    ['07_testing/e2e/shell.spec.mjs', false, false], ['08_versions/v0.1.0', true, true], ['08_versions/README.md', false, false],
    ['09_backups/2026', true, true], ['09_backups/README.md', false, false], ['09_backups/db', true, false], ['09_backups/db/README.md', false, false], ['09_backups/db/demo', true, true],
    ['06_build_temp/dev', true, true], ['06_build_temp/dep_gate.log', false, true], ['06_build_temp/README.md', false, false],
  ];
  it.each(cases)('%s dir=%s -> excluded=%s', (rel, isDir, want) => expect(excluded(rel, isDir)).toBe(want));
});

describe('fillConfig', () => {
  it('sets project id/name and derived resource names, keeps comments and other REPLACE_ME', () => {
    const t = readFileSync(join(root, 'site.config.jsonc'), 'utf8');
    const o = fillConfig(t, 'demo-site', 'Demo Site');
    expect(o).toContain('"id": "demo-site",');
    expect(o).toContain('"name": "Demo Site",');
    expect(o).toContain('"admin_worker": "demo-site-admin"');
    expect(o).toContain('"analytics_engine_dataset": "demo_site_visits"');
    expect(o).toContain('"zone": "REPLACE_ME.com"');
    expect(o).toContain('// short slug');
  });
});

describe('new-site end to end', { timeout: 60_000 }, () => {
  const dest = join(tmp, 'demo_site');
  // Clone from this template's current commit (the release tag may not exist yet while the template is being worked on).
  const head = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  it('copies, renames, clones the template repo with a template remote, refuses a non-empty dest', () => {
    const r = run('node', ['tools/new-site.mjs', 'demo_site', dest, '--ref', head], process.env);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('Next steps');
    // left out
    expect(existsSync(join(dest, '01_git_repo/node_modules'))).toBe(false);
    expect(readdirSync(join(dest, '13_secrets'))).toEqual(['README.md']);
    expect(existsSync(join(dest, '06_build_temp', basename(tmp)))).toBe(false);
    expect(readdirSync(join(dest, '06_build_temp'))).toEqual(['README.md']);
    expect(existsSync(join(dest, '09_backups/db/README.md'))).toBe(true);
    // kept
    for (const p of ['01_git_repo/standards/DOMAINS.md', 'site.config.jsonc', '01_git_repo/package.json', '01_git_repo/tools/new-site.mjs', '12_vendor']) expect(existsSync(join(dest, p)), p).toBe(true);
    // renamed
    expect(readFileSync(join(dest, 'CLAUDE.md'), 'utf8')).toContain('# Demo Site admin');
    expect(readFileSync(join(dest, 'CLAUDE.md'), 'utf8')).not.toContain('[PROJECT NAME]');
    const cfg = readFileSync(join(dest, 'site.config.jsonc'), 'utf8');
    expect(cfg).toContain('"id": "demo-site"');
    expect(cfg).toContain('"name": "Demo Site"');
    expect(readFileSync(join(dest, '.claude/.tpl_version'), 'utf8')).toMatch(/^template=_tpl_admin version=\d+\.\d+\.\d+ created=\d{4}-\d{2}-\d{2} from=[0-9a-f]{40}@[0-9a-f]{7,}\n$/);
    // git
    const g = (...a: string[]) => execFileSync('git', ['-C', join(dest, '01_git_repo'), ...a], { encoding: 'utf8' });
    expect(g('rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main');
    expect(g('for-each-ref', '--format=%(refname:short)', 'refs/heads').trim()).toBe('main');
    expect(g('remote').trim()).toBe('template');
    expect(g('remote', 'get-url', 'template').trim()).toBe(repo.replace(/\/$/, ''));
    // shares the template's history: the template commit is an ancestor, so later releases merge
    expect(g('merge-base', '--is-ancestor', head, 'HEAD') ?? '').toBe('');
    expect(g('status', '--porcelain')).toBe('');
    expect(existsSync(join(dest, '01_git_repo/tools/new-site.mjs'))).toBe(true);
    // refusal
    const again = run('node', ['tools/new-site.mjs', 'demo_site', dest], process.env);
    expect(again.code).toBe(1);
    expect(again.out).toContain('not empty');
  });

  it('uses --config and an empty existing dest', () => {
    const d2 = join(tmp, 'second');
    mkdirSync(d2);
    const cfg = join(tmp, 'mine.jsonc');
    writeFileSync(cfg, readFileSync(join(repo, 'config/demo.site.config.jsonc'), 'utf8'));
    const r = run('node', ['tools/new-site.mjs', 'second', d2, '--config', cfg, '--ref', head], process.env);
    expect(r.code, r.out).toBe(0);
    expect(readFileSync(join(d2, 'site.config.jsonc'), 'utf8')).toContain('"id": "demo"');
  });

  it('a site made from an older template commit merges a newer one and keeps its own change', () => {
    const older = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD~3'], { encoding: 'utf8' }).trim();
    const d4 = join(tmp, 'upgrade');
    expect(run('node', ['tools/new-site.mjs', 'upgrade', d4, '--ref', older], process.env).code).toBe(0);
    const g = (...a: string[]) => execFileSync('git', ['-C', join(d4, '01_git_repo'), ...a], { encoding: 'utf8' });
    writeFileSync(join(d4, '01_git_repo/SITE_NOTE.md'), 'site-only file\n');
    g('add', 'SITE_NOTE.md');
    g('commit', '-q', '-m', 'site: own change');
    g('fetch', '-q', 'template');
    g('merge', '-q', '--no-edit', head);
    expect(g('merge-base', '--is-ancestor', head, 'HEAD')).toBe('');
    expect(existsSync(join(d4, '01_git_repo/SITE_NOTE.md'))).toBe(true);
    expect(g('status', '--porcelain')).toBe('');
  });

  it('refuses a template ref that does not exist (the release must be tagged first)', () => {
    const r = run('node', ['tools/new-site.mjs', 'third', join(tmp, 'third'), '--ref', 'v0.0.0-missing'], process.env);
    expect(r.code).toBe(1);
    expect(r.out).toContain('tag the release first');
  });
});
import { basename } from 'node:path';
