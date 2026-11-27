// Runs the owner script against a fake fetch. No network, no real key.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GATEWAY_BASE_URL } from '../../src/server/config/env';

const FAKE_KEY = 'fake-key-for-test';

function run(overrides: Record<string, string> = {}) {
  const result = spawnSync(
    process.execPath,
    ['--import', pathToFileURL(resolve('apps/web/tests/fakes/fake-gateway.mjs')).href, 'scripts/smoke/gateway-info.mjs'],
    {
      encoding: 'utf8',
      env: { ...process.env, CI: '', LITELLM_BASE_URL: GATEWAY_BASE_URL, LITELLM_API_KEY: FAKE_KEY, ...overrides },
    },
  );
  return { status: result.status, output: result.stdout, requests: result.stderr };
}

describe('gateway-info script', () => {
  it('sends only bodyless GETs to fixed information routes', () => {
    const { status, requests } = run();
    expect(status).toBe(0);
    const root = GATEWAY_BASE_URL.replace(/\/v1$/, '');
    expect(requests.trim().split('\n')).toEqual(
      [`${root}/key/info`, `${root}/v1/model/info`, `${root}/model/info`, `${root}/model_group/info`].map(
        (url) => `REQUEST GET ${url} headers=authorization body=none`,
      ),
    );
  });

  it('prints allowlisted fields and converts rates, never sensitive ones or the key', () => {
    const { output } = run();
    expect(output).not.toContain('MUST-NOT-APPEAR');
    expect(output).not.toContain(FAKE_KEY);
    expect(output).toContain('expires: 2030-01-02T03:04:05Z');
    expect(output).toContain('rpm_limit: 60');
    expect(output).toContain('PRIVATE remaining on this key (USD): 23.500000');
    expect(output).toContain('input USD per million: 2   output USD per million: 10');
    expect(output).toContain('no pricing for the allowed aliases');
    expect(output).toContain('status: 403');
  });

  it.each([
    [{ CI: '1' }],
    [{ LITELLM_BASE_URL: 'https://attacker.example/v1' }],
    [{ LITELLM_API_KEY: '' }],
  ])('refuses to send anything with %j', (overrides) => {
    const { status, requests } = run(overrides);
    expect(status).toBe(1);
    expect(requests).not.toContain('REQUEST');
  });
});
