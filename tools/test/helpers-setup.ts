// Shared helpers for the Phase M tool tests: shimmed PATH (proves no network/CLI use) and a local D1 state.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const repo = new URL('../../', import.meta.url).pathname.replace(/\/$/, '');
export const root = join(repo, '..');
export const demoConfig = join(repo, 'config/demo.site.config.jsonc');

/** A scratch dir under 06_build_temp (the project's rule), removed by the caller. */
export const scratch = (tag: string) => {
  const base = join(root, '06_build_temp');
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, `${tag}-`));
};

/** Directory of fake curl/wrangler/npx/wget/git-push that log any call; returns env + the log path. */
export function shims(dir: string) {
  const bin = join(dir, 'bin');
  const log = join(dir, 'calls.log');
  mkdirSync(bin, { recursive: true });
  writeFileSync(log, '');
  for (const n of ['curl', 'wget', 'wrangler', 'npx', 'npm']) {
    writeFileSync(join(bin, n), `#!/bin/sh\necho "${n} $*" >> "${log}"\nexit 97\n`);
    chmodSync(join(bin, n), 0o755);
  }
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    HTTPS_PROXY: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9', http_proxy: 'http://127.0.0.1:9',
    CF_TOKEN_FILE: join(dir, 'no-such-token'),
  } as NodeJS.ProcessEnv;
  delete env.CF_SETUP_APPROVED;
  delete env.TPL_LAUNCH_APPROVED;
  return { env, calls: () => readFileSync(log, 'utf8') };
}

export const run = (cmd: string, args: string[], env: NodeJS.ProcessEnv, cwd = repo) => {
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
};

/** Local D1 state the way wrangler lays it out, built from the real migrations and the demo seed. Returns the persist dir. */
export function localState(dir: string, { search = true } = {}) {
  const d = join(dir, 'state/v3/d1/miniflare-D1DatabaseObject');
  mkdirSync(d, { recursive: true });
  const db = new DatabaseSync(join(d, 'abc123.sqlite'));
  db.exec('PRAGMA foreign_keys = ON;');
  const mig = join(repo, 'database/migrations');
  for (const f of readdirSync(mig).filter((x) => /^\d{4}_.*\.sql$/.test(x)).sort()) db.exec(readFileSync(join(mig, f), 'utf8'));
  const out = join(dir, 'gen');
  execFileSync('node', ['tools/config-apply.mjs', '--config', 'config/demo.site.config.jsonc', '--demo', '--out', out], { cwd: repo });
  db.exec(readFileSync(join(out, 'database/seed/0000_site_catalog.sql'), 'utf8'));
  for (const f of ['0001_demo_content', '0002_demo_inbox', '0900_insights']) db.exec(readFileSync(join(repo, `database/seed/demo/${f}.sql`), 'utf8'));
  if (!search) db.exec('DELETE FROM search_index');
  db.close();
  return { persist: join(dir, 'state'), file: join(d, 'abc123.sqlite') };
}
export const exists = existsSync;
