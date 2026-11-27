import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { demoConfig, repo, run, scratch, shims } from './helpers-setup.ts';

const tmp = scratch('deploy');
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const deploy = join(repo, 'tools/deploy.sh');

describe('deploy.sh', () => {
  it('--dry-run prints gates, backup, both deploys, rollback plan and release; runs nothing', () => {
    const s = shims(tmp);
    const r = run(deploy, ['--dry-run', '--config', demoConfig, '--demo'], s.env);
    expect(r.code, r.out).toBe(0);
    expect(s.calls()).toBe('');
    for (const want of [
      '-- rollback plan', 'gate clean git tree', 'gate tests green: npm test', 'wrangler d1 migrations list DB -c workers/admin/wrangler.jsonc --remote',
      '-- backup', 'backup-d1.sh', '--dry-run', 'wrangler deploy -c workers/admin/wrangler.jsonc', 'wrangler deploy -c apps/site/wrangler.jsonc',
      'detach only hosts held by a Worker other than demo-site', 'rollback_<timestamp>.json', '-- record release', 'record-release.mjs', 'OK deploy dry-run complete',
    ]) expect(r.out, want).toContain(want);
    expect(r.out.indexOf('-- gates')).toBeLessThan(r.out.indexOf('-- backup'));
    expect(r.out.indexOf('-- backup')).toBeLessThan(r.out.indexOf('-- admin Worker'));
    expect(r.out.indexOf('-- admin Worker')).toBeLessThan(r.out.indexOf('-- site Worker'));
  });

  it('--live refuses without a dated approval or with a stale one', () => {
    const s = shims(tmp);
    for (const env of [s.env, { ...s.env, TPL_LAUNCH_APPROVED: '2020-01-01' }]) {
      const r = run(deploy, ['--live', '--config', demoConfig, '--demo'], env);
      expect(r.code).toBe(65);
      expect(r.out).toContain('TPL_LAUNCH_APPROVED');
    }
    expect(s.calls()).toBe('');
  });

  it('--preview and --rollback need no approval but are never run here: usage errors only', () => {
    expect(run(deploy, ['--config', demoConfig], shims(tmp).env).code).toBe(64);
  });
});
