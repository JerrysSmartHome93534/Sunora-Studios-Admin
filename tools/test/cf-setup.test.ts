import { rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { setRumTag } from '../cfg-json.mjs';
import { demoConfig, repo, root, run, scratch, shims } from './helpers-setup.ts';

const tmp = scratch('cfsetup');
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const sh = (...a: string[]) => join(repo, 'tools', a[0]!);

describe('cf-setup.sh --dry-run', () => {
  it('prints the whole plan, exit 0, with no token, an unroutable proxy and zero calls to curl/wrangler/npx', () => {
    const s = shims(tmp);
    const r = run(sh('cf-setup.sh'), ['--dry-run', '--config', demoConfig, '--demo'], s.env);
    expect(r.code, r.out).toBe(0);
    expect(s.calls()).toBe('');
    expect(r.out).not.toMatch(/Bearer|jq: error/);
    const plan = r.out
      .split('\n')
      .filter((l) => /^\[\d\d\]|^ {5}(GET|POST|PUT|DELETE) /.test(l) || l.startsWith('=='))
      .map((l) => l.replace(/\s{2,}/g, ' ').replace(root, '<T>'));
    expect(plan.join('\n')).toMatchSnapshot();
    expect(r.out.replace(/ +/g, ' ')).toContain('POST /accounts/demo-account/d1/database ');
    expect(r.out).toContain('https://claude.ai/api/mcp/auth_callback');
    expect(r.out).toContain('== plan complete: 14 steps (dry)');
  });

  it('--apply refuses without the approval env, and without a token file even with it', () => {
    const s = shims(tmp);
    const a = run(sh('cf-setup.sh'), ['--apply', '--config', demoConfig, '--demo'], s.env);
    expect(a.code).toBe(65);
    expect(a.out).toContain('CF_SETUP_APPROVED');
    const today = new Date().toLocaleDateString('en-CA');
    const b = run(sh('cf-setup.sh'), ['--apply', '--config', demoConfig, '--demo'], { ...s.env, CF_SETUP_APPROVED: today });
    expect(b.code).toBe(65);
    expect(b.out).toContain('token file not readable');
    const c = run(sh('cf-setup.sh'), ['--apply', '--config', demoConfig, '--demo'], { ...s.env, CF_SETUP_APPROVED: '2020-01-01' });
    expect(c.code).toBe(65);
    expect(s.calls()).toBe('');
  });

  it('rejects a missing mode', () => {
    expect(run(sh('cf-setup.sh'), ['--config', demoConfig], shims(tmp).env).code).toBe(64);
  });
});

describe('setRumTag (Web Analytics tag written back)', () => {
  it('writes the tag into the right site only and keeps comments', () => {
    const t = readFileSync(demoConfig, 'utf8');
    const tag = 'a'.repeat(32);
    const o = setRumTag(t, 'talent', tag);
    expect(o).toContain(`"rum_site_tag": "${tag}"`);
    expect(o.match(/"rum_site_tag": null/g)).toHaveLength(1);
    expect(o.indexOf(tag)).toBeGreaterThan(o.indexOf('"code": "talent"'));
    expect(() => setRumTag(t, 'nope', tag)).toThrow(/not found/);
    expect(() => setRumTag(t, 'main', 'xyz')).toThrow(/32 hex/);
    const f = join(tmp, 'c.jsonc');
    writeFileSync(f, t);
    expect(run('node', ['tools/cfg-json.mjs', '--config', f, '--set-rum', `main=${tag}`], process.env).code).toBe(0);
    expect(readFileSync(f, 'utf8')).toContain(tag);
  });
});

describe('config-apply --state', () => {
  it('fills the real ids from the cf-setup state file', () => {
    const state = join(tmp, 'cf_state.json');
    writeFileSync(state, JSON.stringify({ d1_id: '11111111-2222-3333-4444-555555555555', zone_id: 'z123', aud_admin: 'aud-a', aud_mcp: 'aud-m' }));
    const out = join(tmp, 'gen');
    const r = run('node', ['tools/config-apply.mjs', '--config', demoConfig, '--demo', '--out', out, '--state', state], process.env);
    expect(r.code, r.out).toBe(0);
    const admin = readFileSync(join(out, 'workers/admin/wrangler.jsonc'), 'utf8');
    expect(admin).toContain('11111111-2222-3333-4444-555555555555');
    expect(admin).toContain('"ACCESS_AUD": "aud-a"');
    expect(admin).toContain('"ACCESS_AUD_MCP": "aud-m"');
    expect(admin).toContain('"CF_ZONE_ID": "z123"');
    expect(readFileSync(join(out, 'apps/site/wrangler.jsonc'), 'utf8')).toContain('11111111-2222-3333-4444-555555555555');
  });
});
