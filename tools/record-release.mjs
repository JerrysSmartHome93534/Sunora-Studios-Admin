#!/usr/bin/env node
// Record a release row: POST /api/releases on the admin Worker, signed in with the Access service token.
// Usage: record-release.mjs --url https://<admin host> [--worker admin|site] [--notes "<text>"] [--version <v>] [--sha <hex>]
//        [--token-file 13_secrets/access_service_token.json] [--dry-run]
// version defaults to the root package.json version (the one the admin and site show), sha to `git rev-parse HEAD`. --dry-run prints the request (no secret) and sends nothing.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgVersion = () => JSON.parse(readFileSync(resolve(fileURLToPath(import.meta.url), '../../package.json'), 'utf8')).version;
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', cwd: resolve(fileURLToPath(import.meta.url), '..') }).trim();

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const argv = process.argv.slice(2);
    const get = (f, d = null) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : d);
    const url = get('--url');
    if (!url) throw new Error('usage: record-release.mjs --url <admin url> [--worker admin|site] [--notes <t>] [--dry-run]');
    const body = {
      worker_code: get('--worker', 'admin'),
      version: get('--version') ?? pkgVersion(),
      git_sha: get('--sha') ?? git('rev-parse', 'HEAD'),
      notes: get('--notes', ''),
    };
    const endpoint = new URL('/api/releases', url).toString();
    if (argv.includes('--dry-run')) {
      console.log(`POST ${endpoint}`);
      console.log('headers: content-type: application/json, CF-Access-Client-Id: <from token file>, CF-Access-Client-Secret: <from token file>');
      console.log(JSON.stringify(body));
    } else {
      const tok = JSON.parse(readFileSync(get('--token-file', '13_secrets/access_service_token.json'), 'utf8')).result ?? {};
      const res = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', 'CF-Access-Client-Id': tok.client_id, 'CF-Access-Client-Secret': tok.client_secret }, body: JSON.stringify(body) });
      if (res.status !== 201) throw new Error(`release not recorded: HTTP ${res.status}`);
      console.log(`release recorded: ${body.worker_code} ${body.version} ${body.git_sha.slice(0, 7)}`);
    }
  } catch (e) {
    console.error(`record-release: ${e.message}`);
    process.exit(1);
  }
}
