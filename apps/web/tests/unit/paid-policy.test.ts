import { describe, expect, it } from 'vitest';
import { parseWebEnv } from '../../src/server/config/env';
import { paidPolicy } from '../../src/server/config/paid-policy';
import { fakeWebEnv } from '../fakes/web-env';

const CAPS = {
  RUNS_PAUSED: 'false',
  BUDGET_ENFORCEMENT_MODE: 'conservative-call-cap',
  GLOBAL_MAX_MODEL_CALLS: '178',
  DEV_MAX_MODEL_CALLS: '58',
  JUDGING_MAX_MODEL_CALLS: '120',
};

/** Obviously invented rates, for arithmetic only. */
const PRICED = {
  ...CAPS,
  BUDGET_ENFORCEMENT_MODE: 'verified-price',
  SONNET_INPUT_USD_PER_MILLION: '10',
  SONNET_OUTPUT_USD_PER_MILLION: '20.5',
  HAIKU_INPUT_USD_PER_MILLION: '1',
  HAIKU_OUTPUT_USD_PER_MILLION: '2',
};

function resolve(overrides: Record<string, string | undefined> = {}) {
  const env = parseWebEnv(fakeWebEnv(overrides));
  if (!env.ok) throw new Error(env.invalid.join());
  return paidPolicy(env.config);
}

function policy(overrides: Record<string, string | undefined> = CAPS) {
  const result = resolve(overrides);
  if (!result.ok) throw new Error(result.blockers.join());
  return result.policy;
}

describe('paid run policy', () => {
  it('does not exist while runs are paused, which is the default', () => {
    expect(resolve()).toMatchObject({ ok: false });
    expect(resolve({ ...CAPS, RUNS_PAUSED: 'true' })).toEqual({ ok: false, blockers: ['RUNS_PAUSED'] });
    expect(resolve({ ...CAPS, RUNS_PAUSED: undefined })).toEqual({ ok: false, blockers: ['RUNS_PAUSED'] });
  });

  it('does not exist on a preview deployment', () => {
    const hosted = { APP_ORIGIN: 'https://a.example', TARGET_PUBLIC_ORIGIN: 'https://b.example', VERCEL_ENV: 'preview' };
    expect(resolve({ ...CAPS, ...hosted })).toEqual({ ok: false, blockers: ['RUNS_PAUSED'] });
  });

  it.each(['GLOBAL_MAX_MODEL_CALLS', 'DEV_MAX_MODEL_CALLS', 'JUDGING_MAX_MODEL_CALLS'])(
    'does not exist without %s',
    (name) => {
      expect(resolve({ ...CAPS, [name]: undefined })).toEqual({ ok: false, blockers: [`${name} missing`] });
    },
  );

  it('does not exist in verified-price mode without every rate above zero', () => {
    expect(resolve({ ...PRICED, HAIKU_OUTPUT_USD_PER_MILLION: undefined })).toEqual({
      ok: false,
      blockers: ['HAIKU_OUTPUT_USD_PER_MILLION missing'],
    });
    expect(resolve({ ...PRICED, SONNET_INPUT_USD_PER_MILLION: '0' })).toMatchObject({ ok: false });
  });

  it('uses the approved caps and runtime limits for the development phase', () => {
    const result = policy();
    expect(result).toMatchObject({
      phase: 'development',
      limits: { phaseCalls: 58, globalCalls: 178, requestsPerMinute: 45 },
      envelope: { calls: 12, tokens: 40_000, costMicroUsd: 0 },
      durationMs: 180_000,
      leaseTtlMs: 360_000,
    });
    expect(result.reserveCost('claude-sonnet-5-5', 10_000, 1_200)).toBe(0);
    expect(result.settledCost('claude-haiku', { promptTokens: 1, completionTokens: 1, totalTokens: 2 })).toBeNull();
  });

  it('selects the judging caps from the server phase only', () => {
    expect(policy({ ...CAPS, BUDGET_PHASE: 'judging' })).toMatchObject({
      phase: 'judging',
      limits: { phaseCalls: 120, phaseCostMicroUsd: 15_000_000, globalCostMicroUsd: 23_000_000 },
    });
  });

  it('never lets a schema ceiling raise a runtime limit, and allows lower ones', () => {
    expect(policy({ ...CAPS, MAX_RUN_MODEL_CALLS: '15', MAX_RUN_TOKENS: '50000' }).envelope).toMatchObject({
      calls: 12,
      tokens: 40_000,
    });
    expect(policy({ ...CAPS, MAX_RUN_MODEL_CALLS: '6', MAX_RUN_TOKENS: '20000', MAX_GATEWAY_RPM: '10' })).toMatchObject({
      envelope: { calls: 6, tokens: 20_000 },
      limits: { requestsPerMinute: 10 },
    });
  });

  it('prices in integer micro-USD, rounding up, with a worst-case run envelope', () => {
    const result = policy(PRICED);
    expect(result.reserveCost('claude-sonnet-5-5', 1_000, 1_200)).toBe(34_600);
    // 3 input tokens at 1 USD per million plus 1 output token at 2: five micro-USD.
    expect(result.reserveCost('claude-haiku', 3, 1)).toBe(5);
    expect(result.reserveCost('claude-sonnet-5-5', 1, 1)).toBe(31);
    // Worst call: 7,756 input and 2,400 output Sonnet tokens.
    expect(result.envelope.costMicroUsd).toBe(12 * (77_560 + 49_200));
    expect(result.settledCost('claude-haiku', { promptTokens: 100, completionTokens: 50, totalTokens: 150 })).toBe(200);
    expect(result.settledCost('claude-haiku', { promptTokens: 100, completionTokens: null, totalTokens: 150 })).toBeNull();
  });
});
