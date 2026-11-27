import { describe, expect, it } from 'vitest';
import { browserProcessEnv } from '../../src/server/infrastructure/browser/launch';
import { isAllowedRequest } from '../../src/server/infrastructure/browser/policy';

const origin = 'https://target.example';

describe('spike network policy', () => {
  it.each([
    ['GET', `${origin}/spike`],
    ['GET', `${origin}/_next/static/chunks/a.js?dpl=abc`],
    ['POST', `${origin}/api/spike/calculate`],
  ])('allows %s %s', (method, url) => {
    expect(isAllowedRequest(method, url, origin)).toBe(true);
  });

  it.each([
    ['GET', `${origin}/editor`],
    ['GET', `${origin}/spike?x=1`],
    ['GET', `${origin}/spike#x`],
    ['POST', `${origin}/spike`],
    ['GET', `${origin}/api/spike/calculate`],
    ['GET', `${origin}/_next/static/../../editor`],
    ['GET', 'https://user@target.example/spike'],
    ['GET', 'https://target.example:8443/spike'],
    ['GET', 'http://target.example/spike'],
    ['GET', 'https://target.example.attacker.test/spike'],
    ['GET', 'http://169.254.169.254/latest/meta-data'],
    ['GET', 'file:///etc/passwd'],
    ['GET', 'not a url'],
  ])('denies %s %s', (method, url) => {
    expect(isAllowedRequest(method, url, origin)).toBe(false);
  });
});

describe('browser subprocess environment', () => {
  it('passes only runtime variables, never credentials', () => {
    const env = browserProcessEnv({
      PATH: '/bin',
      HOME: '/tmp',
      LITELLM_API_KEY: 'fake',
      UPSTASH_REDIS_REST_TOKEN: 'fake',
      SESSION_SIGNING_SECRET: 'fake',
      SPIKE_TOKEN: 'fake',
    });
    expect(env).toEqual({ PATH: '/bin', HOME: '/tmp' });
  });
});
