#!/usr/bin/env node
// Local stand-in for Cloudflare Access (standards/AUTH.md "Local development"). There is no switch that turns auth
// off: the Worker runs the same JWT check everywhere, and this tool only supplies a local key set and test tokens.
//
//   node tools/dev-access.mjs [serve] [--port 8799]
//        serves the public key at http://dev-access.localhost:<port>/cdn-cgi/access/certs (bound to 127.0.0.1)
//   node tools/dev-access.mjs mint --email you@example.test --aud <aud> [--team dev-access.localhost] [--ttl 3600]
//   node tools/dev-access.mjs mint --service my-claude --aud <aud>        (a service token: common_name)
//
// The key pair lives in .dev-access/ (gitignored, created on first use) so tokens survive a restart.
// The Worker accepts it only when ACCESS_TEAM_DOMAIN is a *.localhost name AND DEMO=1 (demo config).
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_PORT = 8799;
export const DEFAULT_TEAM = 'dev-access.localhost';
const KID = 'dev-access-1';
const subtle = globalThis.crypto.subtle;

const b64u = (bytes) => Buffer.from(bytes).toString('base64url');
const b64uJson = (o) => b64u(new TextEncoder().encode(JSON.stringify(o)));

/** Load the key pair from `dir`, or generate it there. Returns { privateJwk, publicJwk }. */
export async function loadOrCreateKey(dir = join(root, '.dev-access')) {
  const file = join(dir, 'key.jwk.json');
  try {
    const stored = JSON.parse(await readFile(file, 'utf8'));
    return { privateJwk: stored.private, publicJwk: stored.public };
  } catch {
    // first use: generate below
  }
  const pair = await subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const privateJwk = { ...(await subtle.exportKey('jwk', pair.privateKey)), kid: KID, alg: 'RS256', use: 'sig' };
  const publicJwk = { ...(await subtle.exportKey('jwk', pair.publicKey)), kid: KID, alg: 'RS256', use: 'sig' };
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(file, JSON.stringify({ private: privateJwk, public: publicJwk }, null, 2), { mode: 0o600 });
  return { privateJwk, publicJwk };
}

/** Sign an Access-shaped RS256 JWT. `claims` are merged over the defaults (iss, aud, iat, nbf, exp). */
export async function mintToken({ privateJwk, team = DEFAULT_TEAM, aud, email, service, ttlSeconds = 3600, nowSeconds = Math.floor(Date.now() / 1000), claims = {} }) {
  if (!aud) throw new Error('mint: --aud is required');
  if (!email && !service) throw new Error('mint: --email or --service is required');
  const header = { alg: 'RS256', kid: privateJwk.kid ?? KID, typ: 'JWT' };
  const payload = {
    iss: `https://${team}`,
    aud: [aud],
    iat: nowSeconds,
    nbf: nowSeconds,
    exp: nowSeconds + ttlSeconds,
    ...(email ? { email, sub: `dev-${email}`, type: 'app' } : { common_name: service, sub: '', type: 'app' }),
    ...claims,
  };
  const key = await subtle.importKey('jwk', privateJwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const signingInput = `${b64uJson(header)}.${b64uJson(payload)}`;
  const sig = await subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signingInput));
  return `${signingInput}.${b64u(new Uint8Array(sig))}`;
}

/** HTTP server exposing the JWKS. Listens on 127.0.0.1 only. */
export function certsServer(publicJwk) {
  return createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/cdn-cgi/access/certs') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ keys: [publicJwk] }));
    } else {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    }
  });
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[++i];
    else out._.push(argv[i]);
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0] ?? 'serve';
  const { privateJwk, publicJwk } = await loadOrCreateKey();
  if (cmd === 'mint') {
    const team = args.team ?? DEFAULT_TEAM;
    if (!/(^|\.)localhost$/.test(team)) throw new Error('mint: this tool only signs for a *.localhost team');
    const token = await mintToken({ privateJwk, team, aud: args.aud, email: args.email, service: args.service, ttlSeconds: Number(args.ttl ?? 3600) });
    console.log(token);
  } else if (cmd === 'serve') {
    const port = Number(args.port ?? DEFAULT_PORT);
    const server = certsServer(publicJwk);
    server.listen(port, '127.0.0.1', () => console.log(`dev-access: keys at http://${DEFAULT_TEAM}:${port}/cdn-cgi/access/certs (pid ${process.pid})`));
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
  } else {
    throw new Error(`unknown command: ${cmd} (serve | mint)`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`dev-access: ${e.message}`);
    process.exit(1);
  });
}
