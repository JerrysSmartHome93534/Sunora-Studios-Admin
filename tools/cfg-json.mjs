#!/usr/bin/env node
// Usage: node tools/cfg-json.mjs --config <site.config.jsonc> [--demo]            print the validated config as JSON (for jq)
//        node tools/cfg-json.mjs --config <file> --set-rum <site_code>=<tag>      write a Web Analytics site tag back into the config
// Shared by cf-setup.sh, deploy.sh and backup-d1.sh. Needs Node 24 (runs the TypeScript loader directly).
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../packages/core/src/config.ts';

/** Replace `"rum_site_tag": null` (or an old tag) inside the site entry with the given code. Comments are kept. */
export function setRumTag(text, code, tag) {
  if (!/^[0-9a-f]{32}$/.test(tag)) throw new Error('rum site tag must be 32 hex characters');
  const at = text.search(new RegExp(`"code"\\s*:\\s*"${code}"`));
  if (at < 0) throw new Error(`site code not found in config: ${code}`);
  const rest = text.slice(at);
  const re = /("rum_site_tag"\s*:\s*)(null|"[^"]*")/;
  if (!re.test(rest)) throw new Error(`no rum_site_tag field under site ${code}`);
  return text.slice(0, at) + rest.replace(re, `$1"${tag}"`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const argv = process.argv.slice(2);
    const get = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : null);
    const config = get('--config');
    if (!config) throw new Error('usage: cfg-json.mjs --config <file> [--demo] [--set-rum code=tag]');
    const rum = get('--set-rum');
    if (rum) {
      const [code, tag] = rum.split('=');
      await writeFile(resolve(config), setRumTag(await readFile(resolve(config), 'utf8'), code, tag));
      console.log(`set rum_site_tag for site ${code}`);
    } else {
      console.log(JSON.stringify(await loadConfig(resolve(config), { demo: argv.includes('--demo') })));
    }
  } catch (e) {
    console.error(`cfg-json: ${e.message}`);
    process.exit(1);
  }
}
