import { describe, expect, it } from 'vitest';
import { addOrigin, checkOrigin, scriptAllowed } from './origins.ts';

describe('script origin check', () => {
  it('accepts bare https origins, lower-cased and trimmed', () => {
    expect(checkOrigin(' HTTPS://Plausible.IO ')).toEqual({ ok: true, origin: 'https://plausible.io' });
    expect(checkOrigin('https://cdn.example.com:8443')).toEqual({ ok: true, origin: 'https://cdn.example.com:8443' });
  });
  it('refuses http, with its own reason', () => {
    expect(checkOrigin('http://plausible.io')).toEqual({ ok: false, problem: 'not_https' });
    expect(checkOrigin('ftp://plausible.io')).toEqual({ ok: false, problem: 'not_https' });
  });
  it('refuses paths, queries, fragments and a trailing slash', () => {
    for (const bad of ['https://a.com/', 'https://a.com/x.js', 'https://a.com?x=1', 'https://a.com#top']) expect(checkOrigin(bad)).toEqual({ ok: false, problem: 'has_path' });
  });
  it('refuses wildcards, bare hosts, empty input, userinfo and junk', () => {
    expect(checkOrigin('https://*.example.com')).toEqual({ ok: false, problem: 'wildcard' });
    expect(checkOrigin('plausible.io')).toEqual({ ok: false, problem: 'invalid' });
    expect(checkOrigin('   ')).toEqual({ ok: false, problem: 'empty' });
    expect(checkOrigin('https://user:pw@a.com')).toEqual({ ok: false, problem: 'invalid' });
    expect(checkOrigin('https://-a.com')).toEqual({ ok: false, problem: 'invalid' });
    expect(checkOrigin('https://a b.com')).toEqual({ ok: false, problem: 'invalid' });
  });
  it('adds once, and stops at the cap', () => {
    const one = addOrigin([], 'https://a.com');
    expect(one).toEqual({ ok: true, list: ['https://a.com'] });
    expect(addOrigin(['https://a.com'], 'HTTPS://A.com')).toEqual({ ok: false, problem: 'duplicate' });
    expect(addOrigin(['https://a.com', 'https://b.com'], 'https://c.com', 2)).toEqual({ ok: false, problem: 'too_many' });
    expect(addOrigin([], 'http://a.com')).toEqual({ ok: false, problem: 'not_https' });
  });
});

describe('script URL against the allow-list', () => {
  const origins = ['https://plausible.io'];
  it('needs https, a path and a listed origin', () => {
    expect(scriptAllowed('https://plausible.io/js/script.js', origins)).toBe(true);
    expect(scriptAllowed('https://plausible.io', origins)).toBe(false);
    expect(scriptAllowed('http://plausible.io/x.js', origins)).toBe(false);
    expect(scriptAllowed('https://evil.io/x.js', origins)).toBe(false);
    expect(scriptAllowed('https://plausible.io.evil.io/x.js', origins)).toBe(false);
    expect(scriptAllowed('https://user@plausible.io/x.js', origins)).toBe(false);
    expect(scriptAllowed('alert(1)', origins)).toBe(false);
  });
});
