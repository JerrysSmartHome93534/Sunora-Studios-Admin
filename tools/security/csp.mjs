#!/usr/bin/env node
// Builds the Content-Security-Policy for the admin console and the sites (standards/AUTH.md).
// The policy text itself lives in packages/core/src/csp.ts (also used by the Workers at runtime).
//
//   node tools/security/csp.mjs admin --build apps/admin/build --config <site.config.jsonc> [--demo] [--write-headers]
//       hashes every inline script of <build>/index.html and prints the admin CSP;
//       --write-headers writes <build>/_headers (static assets are served without the Worker, so they need it).
//   node tools/security/csp.mjs site --media media.example.com [--origins https://a.example,https://b.example]
//       prints a site CSP for the given script allow-list (site_setting `code_injection_script_origins`).
// Needs Node 24 (runs the TypeScript module directly).
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { adminAssetHeaders, buildAdminCsp, buildSiteCsp, headersFile, htmlScriptHashes } from '../../packages/core/src/csp.ts';
import { loadConfig } from '../../packages/core/src/config.ts';

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--demo' || a === '--write-headers') out[a.slice(2)] = true;
    else if (a.startsWith('--')) out[a.slice(2)] = argv[++i];
    else out._.push(a);
  }
  return out;
}

/** Admin CSP for a built admin app directory. */
export async function adminPolicy(buildDir, mediaHost) {
  const html = await readFile(join(buildDir, 'index.html'), 'utf8');
  const hashes = await htmlScriptHashes(html);
  return { csp: buildAdminCsp({ mediaHost, scriptHashes: hashes }), hashes };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  if (cmd === 'admin') {
    if (!args.build || !args.config) throw new Error('usage: csp.mjs admin --build <dir> --config <path> [--demo] [--write-headers]');
    const config = await loadConfig(resolve(args.config), { demo: Boolean(args.demo) });
    const build = resolve(args.build);
    const { csp, hashes } = await adminPolicy(build, config.domains.media);
    if (args['write-headers']) {
      await writeFile(join(build, '_headers'), headersFile(adminAssetHeaders(csp)));
      console.log(`csp: wrote ${join(args.build, '_headers')} (${hashes.length} inline script hash${hashes.length === 1 ? '' : 'es'})`);
    } else {
      console.log(csp);
    }
  } else if (cmd === 'site') {
    if (!args.media) throw new Error('usage: csp.mjs site --media <host> [--origins a,b]');
    console.log(buildSiteCsp({ mediaHost: args.media, scriptOrigins: (args.origins ?? '').split(',').filter(Boolean) }));
  } else {
    throw new Error('usage: csp.mjs admin|site ... (see the header of this file)');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  main().catch((e) => {
    console.error(`csp: ${e.message}`);
    process.exit(1);
  });
}
