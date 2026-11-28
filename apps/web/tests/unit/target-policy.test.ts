// Target URL validation, the per-run allowlist, price parsing and isolation from LegacyMart.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { bindLegacyMartTarget, LEGACYMART_PROFILE } from '../../src/server/config/targets';
import { BrowserFailure } from '../../src/server/domain/experiment/failures';
import { parseUsdCents } from '../../src/server/infrastructure/browser/completion';
import { classifyRequest, type RequestFacts } from '../../src/server/infrastructure/browser/target-policy';

const origin = 'https://target.example';
const token = 'AbC123_-xyz';
const url = `${origin}/challenge/${token}`;
const target = bindLegacyMartTarget(url, origin, true);

describe('challenge URL', () => {
  it('accepts exactly the configured origin and challenge path', () => {
    expect(target.pageUrl).toBe(url);
    expect(target.submissionUrl).toBe(`${origin}/api/challenges/${token}/calculate`);
    expect(bindLegacyMartTarget(`http://localhost:3001/challenge/a`, 'http://localhost:3001', false).origin).toBe(
      'http://localhost:3001',
    );
  });

  it.each([
    ['another host', `https://evil.example/challenge/${token}`],
    ['a lookalike host', `https://target.example.evil.test/challenge/${token}`],
    ['plain HTTP', `http://target.example/challenge/${token}`],
    ['another port', `https://target.example:8443/challenge/${token}`],
    ['an explicit default port', `https://target.example:443/challenge/${token}`],
    ['credentials', `https://user:pw@target.example/challenge/${token}`],
    ['a query', `${url}?a=1`],
    ['an empty query', `${url}?`],
    ['a fragment', `${url}#x`],
    ['a trailing slash', `${url}/`],
    ['an extra segment', `${url}/calculate`],
    ['the editor', `${origin}/editor`],
    ['the creation endpoint', `${origin}/api/challenges`],
    ['no token', `${origin}/challenge/`],
    ['a dot segment', `${origin}/challenge/../editor`],
    ['an encoded dot segment', `${origin}/challenge/%2e%2e`],
    ['an encoded slash', `${origin}/challenge/a%2fb`],
    ['a backslash', `${origin}\\challenge\\${token}`],
    ['whitespace', ` ${url}`],
    ['an upper-case host', `https://TARGET.example/challenge/${token}`],
    ['an overlong token', `${origin}/challenge/${'a'.repeat(257)}`],
    ['an overlong URL', `${origin}/challenge/${'a'.repeat(600)}`],
    ['a private address', `https://169.254.169.254/challenge/${token}`],
    ['a file URL', 'file:///etc/passwd'],
    ['not a URL', 'challenge'],
    ['not a string', 42],
  ])('rejects %s without repeating it', (_label, candidate) => {
    let caught: unknown;
    try {
      bindLegacyMartTarget(candidate, origin, true);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(BrowserFailure);
    expect(caught).toMatchObject({ code: 'INVALID_TARGET', message: 'INVALID_TARGET at target-url' });
  });

  it('rejects a misconfigured or plain-HTTP origin on a hosted deployment', () => {
    for (const [bad, hosted] of [
      ['http://localhost:3001', true],
      ['http://target.example', false],
      ['https://target.example/', true],
    ] as const) {
      expect(() => bindLegacyMartTarget(`${bad}/challenge/a`, bad, hosted)).toThrow(BrowserFailure);
    }
  });

  it('never serialises the token', () => {
    expect(JSON.stringify({ target })).toBe('{"target":"[target]"}');
    expect(`${target.toString()}${Object.keys(target).join()}`).not.toContain(token);
    expect(JSON.stringify(Object.values(target))).not.toContain(token);
  });

  it('keeps only the allowlist and completion strategy in the catalog entry', () => {
    expect(Object.keys(LEGACYMART_PROFILE).sort()).toEqual([
      'completion',
      'pagePath',
      'staticPathPrefix',
      'submissionPath',
      'tokenPattern',
    ]);
    expect(JSON.stringify(LEGACYMART_PROFILE)).not.toMatch(/amount|member|region|weekend|label|F\d/i);
  });
});

describe('per-run allowlist', () => {
  const request = (patch: Partial<RequestFacts> & { url: string }): RequestFacts => ({
    method: 'GET',
    resourceType: 'script',
    isNavigation: false,
    fromMainFrame: true,
    ...patch,
  });
  const page = request({ url, isNavigation: true, resourceType: 'document' });
  const submission = request({ url: target.submissionUrl, method: 'POST', resourceType: 'fetch' });
  const asset = request({ url: `${origin}/_next/static/chunks/a.js?dpl=abc` });

  it('allows the challenge page, its static assets and its calculate request', () => {
    expect(classifyRequest(target, page)).toBe('page');
    expect(classifyRequest(target, submission)).toBe('submission');
    expect(classifyRequest(target, asset)).toBe('static');
  });

  it.each([
    ['the editor', { ...page, url: `${origin}/editor` }],
    ['another challenge page', { ...page, url: `${origin}/challenge/other` }],
    ['the page with a query', { ...page, url: `${url}?x=1` }],
    ['a script fetch of the page', { ...page, isNavigation: false, resourceType: 'fetch' }],
    ['a POST to the page', { ...page, method: 'POST' }],
    ['creating a challenge', { ...submission, url: `${origin}/api/challenges` }],
    ['another challenge calculation', { ...submission, url: `${origin}/api/challenges/other/calculate` }],
    ['reading the calculation', { ...submission, method: 'GET' }],
    ['a form-post calculation', { ...submission, resourceType: 'document', isNavigation: true }],
    ['a beacon calculation', { ...submission, resourceType: 'ping' }],
    ['the calculation from a popup or frame', { ...submission, fromMainFrame: false }],
    ['the page in a popup or frame', { ...page, fromMainFrame: false }],
    ['a script fetch of an asset', { ...asset, resourceType: 'fetch' }],
    ['a document under the static prefix', { ...asset, isNavigation: true }],
    ['a POST under the static prefix', { ...asset, method: 'POST' }],
    ['an escape from the static prefix', { ...asset, url: `${origin}/_next/static/../../editor` }],
    ['an encoded escape', { ...asset, url: `${origin}/_next/static/..%2f..%2feditor` }],
    ['an encoded backslash escape', { ...asset, url: `${origin}/_next/static/%5c..%5ceditor` }],
    ['another origin asset', { ...asset, url: 'https://evil.example/_next/static/a.js' }],
    ['an internal address', { ...asset, url: 'http://169.254.169.254/latest/meta-data' }],
    ['a data URL', { ...asset, url: 'data:text/javascript,1' }],
    ['not a URL', { ...asset, url: 'nonsense' }],
    ['the hand-off page', { ...page, url: `${origin}/editor/handoff` }],
    ['random challenge creation', { ...page, method: 'POST', url: `${origin}/api/challenges/random` }],
    ['challenge creation', { ...page, method: 'POST', url: `${origin}/api/challenges` }],
  ])('denies %s', (_label, facts) => {
    expect(classifyRequest(target, facts)).toBeNull();
  });
});

describe('price text', () => {
  it.each([
    ['$0.00', 0],
    ['$160.00', 16_000],
    ['$1,234.56', 123_456],
    ['USD 0.05', 5],
    ['10000.00', 1_000_000],
    ['12.30 USD', 1_230],
  ])('reads %s exactly', (text, cents) => {
    expect(parseUsdCents(text)).toBe(cents);
  });

  it.each(['', '$', '160', '$160.0', '$160.000', '$-1.00', '$1,00.00', '€1.00', '$10000.01', '$1.00x', 'USD 1.00 USD', '1e3.00'])(
    'refuses %j',
    (text) => {
      expect(parseUsdCents(text)).toBeNull();
    },
  );
});

describe('isolation from the target', () => {
  const sources = readdirSync('apps/web/src', { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

  it('has no import of target code or fixtures, and no code-evaluating construct', () => {
    expect(sources.length).toBeGreaterThan(20);
    for (const file of sources) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/from\s+'[^']*(apps\/target|@rulezero\/target|\.\.\/target\/|fixtures\/)/);
      expect(text, file).not.toMatch(/(?<![.\w])eval\(|new Function\(|TARGET_CHALLENGE_KEY/);
    }
  });

  it('names no LegacyMart field, label or setting in the production core', () => {
    const generic = sources.filter((file) => /domain|application|ports|infrastructure[\\/]browser/.test(file));
    const core = generic.filter((file) => !/policy\.ts$/.test(file) || file.endsWith('target-policy.ts'));
    expect(core.length).toBeGreaterThan(10);
    for (const file of core) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(
        /Cart amount|Calculate quote|Final price|Weekend order|data-result-|\/api\/challenges|\/challenge\/|goldDiscountBps|bulkThreshold/,
      );
    }
  });

  it('is enforced by lint: web code cannot import the target or the challenge answers', async () => {
    const eslint = new ESLint();
    const [result] = await eslint.lintText(
      "import { quoteCents } from '../../../../target/src/server/challenge/oracle';\n" +
        "import presets from '../../../../../fixtures/hidden-challenges.json';\n" +
        'export const x = [quoteCents, presets];\n',
      { filePath: 'apps/web/src/server/domain/wire.ts' },
    );
    const restricted = result?.messages.filter((message) => message.ruleId === 'no-restricted-imports') ?? [];
    expect(restricted).toHaveLength(2);
  }, 60_000);
});
