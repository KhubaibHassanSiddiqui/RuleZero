import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { paidRunBlockers, parseSpikeEnv, parseStorageEnv, parseWebEnv, usdToMicroUsd } from '../../src/server/config/env';
import { fakeWebEnv } from '../fakes/web-env';

function config(overrides: Record<string, string | undefined> = {}) {
  const result = parseWebEnv(fakeWebEnv(overrides));
  if (!result.ok) throw new Error(`unexpected invalid: ${result.invalid.join()}`);
  return result.config;
}

function invalid(overrides: Record<string, string | undefined>) {
  const result = parseWebEnv(fakeWebEnv(overrides));
  return result.ok ? [] : result.invalid;
}

describe('web environment', () => {
  it('applies safe defaults: paused, development, documented limits', () => {
    expect(config()).toMatchObject({
      RUNS_PAUSED: true,
      ENABLE_API_FALLBACK: false,
      BUDGET_PHASE: 'development',
      MAX_RUN_MODEL_CALLS: 12,
      MAX_RUN_TOKENS: 40_000,
      MAX_GATEWAY_RPM: 45,
      DEV_MAX_COST_USD: 8_000_000,
      JUDGING_MAX_COST_USD: 15_000_000,
      CONTEST_LOCAL_MAX_COST_USD: 23_000_000,
    });
  });

  it('accepts the committed example file only once the blank secrets are filled', () => {
    const example: Record<string, string> = {};
    for (const line of readFileSync('.env.web.example', 'utf8').split(/\r?\n/)) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
      if (match?.[1] !== undefined) example[match[1]] = match[2] ?? '';
    }
    const fake = fakeWebEnv();
    const filled = { ...example };
    for (const name of ['LITELLM_API_KEY', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'SESSION_SIGNING_SECRET']) {
      expect(example[name]).toBe('');
      filled[name] = fake[name] ?? '';
    }
    expect(parseWebEnv(filled)).toMatchObject({ ok: true });
    expect(parseWebEnv(example)).toMatchObject({ ok: false });
  });

  it.each([
    ['LITELLM_BASE_URL', 'https://apissidevbuddy-qa.ssidecisions.com/litellm/v1/v1'],
    ['LITELLM_BASE_URL', 'https://attacker.example/v1'],
    ['LITELLM_MODEL', 'gpt-4'],
    ['LITELLM_FAST_MODEL', 'claude-haiku-latest'],
    ['LITELLM_API_KEY', '   '],
    ['SESSION_SIGNING_SECRET', Buffer.alloc(16).toString('base64')],
    ['APP_ORIGIN', 'http://example.com'],
    ['APP_ORIGIN', 'https://example.com/path'],
    ['TARGET_PUBLIC_ORIGIN', 'https://user:pw@example.com'],
    ['MAX_RUN_MODEL_CALLS', '16'],
    ['MAX_RUN_MODEL_CALLS', '1e1'],
    ['MAX_GATEWAY_RPM', '60'],
    ['DEV_MAX_COST_USD', '9'],
    ['CONTEST_LOCAL_MAX_COST_USD', '25'],
    ['RUNS_PAUSED', 'no'],
    ['LEASE_TTL_SECONDS', '100'],
  ])('rejects %s=%j and reports only the name', (name, value) => {
    expect(invalid({ [name]: value })).toEqual([name]);
  });

  it('forbids plain HTTP origins on any hosted deployment', () => {
    expect(invalid({ VERCEL_ENV: 'production' })).toEqual(['APP_ORIGIN', 'TARGET_PUBLIC_ORIGIN']);
  });

  it('forces previews to stay paused', () => {
    const hosted = { APP_ORIGIN: 'https://a.example', TARGET_PUBLIC_ORIGIN: 'https://b.example', RUNS_PAUSED: 'false' };
    expect(config({ ...hosted, VERCEL_ENV: 'preview' }).RUNS_PAUSED).toBe(true);
    expect(config({ ...hosted, VERCEL_ENV: 'production' }).RUNS_PAUSED).toBe(false);
  });

  it('accepts Marketplace KV_REST_API_* names', () => {
    expect(parseStorageEnv({ KV_REST_API_URL: 'https://kv.example.invalid', KV_REST_API_TOKEN: 'fake' })).toMatchObject({
      ok: true,
      config: { UPSTASH_REDIS_REST_URL: 'https://kv.example.invalid' },
    });
  });

  it('fails readiness until call caps and verified rates exist', () => {
    expect(paidRunBlockers(config())).toContain('RUNS_PAUSED');
    const unpaused = { RUNS_PAUSED: 'false' };
    expect(paidRunBlockers(config(unpaused))).toHaveLength(7);
    const caps = { ...unpaused, GLOBAL_MAX_MODEL_CALLS: '100', DEV_MAX_MODEL_CALLS: '40', JUDGING_MAX_MODEL_CALLS: '60' };
    expect(paidRunBlockers(config(caps))).toHaveLength(4);
    expect(paidRunBlockers(config({ ...caps, BUDGET_ENFORCEMENT_MODE: 'conservative-call-cap' }))).toEqual([]);
  });

  it('converts USD to integer micro-USD exactly', () => {
    expect(usdToMicroUsd('0.1')).toBe(100_000);
    expect(usdToMicroUsd('8')).toBe(8_000_000);
    expect(usdToMicroUsd('-1')).toBeUndefined();
    expect(usdToMicroUsd('1.0000001')).toBeUndefined();
  });
});

describe('spike gate', () => {
  const base = { SPIKE_TOKEN: 'x'.repeat(32), TARGET_PUBLIC_ORIGIN: 'http://localhost:3001' };

  it('is disabled by default, with a short token, when unpaused or with a plain HTTP hosted origin', () => {
    expect(parseSpikeEnv({})).toBeUndefined();
    expect(parseSpikeEnv({ ...base, SPIKE_TOKEN: 'short' })).toBeUndefined();
    expect(parseSpikeEnv({ ...base, RUNS_PAUSED: 'false' })).toBeUndefined();
    expect(parseSpikeEnv({ ...base, VERCEL_ENV: 'production' })).toBeUndefined();
    expect(parseSpikeEnv(base)).toEqual({ token: base.SPIKE_TOKEN, targetOrigin: base.TARGET_PUBLIC_ORIGIN });
  });
});
