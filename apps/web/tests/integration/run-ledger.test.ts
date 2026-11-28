// The paid ledger's real Lua on the in-memory emulation. This does not prove behaviour on Upstash.
import { beforeEach, describe, expect, it } from 'vitest';
import type { AdmitRequest, ContestLimits, RunLease } from '../../src/server/ports/budget';
import { createLedger } from '../../src/server/infrastructure/redis/admission';
import { contestKeyPrefix, createRunLedger } from '../../src/server/infrastructure/redis/run-ledger';
import { verifyRunLedger } from '../live/ledger-verification';
import { memoryRedis } from '../fakes/memory-redis';

const { redis, runner } = memoryRedis();

const limits: ContestLimits = {
  phaseCalls: 58,
  globalCalls: 178,
  phaseCostMicroUsd: 1_000,
  globalCostMicroUsd: 2_000,
  requestsPerMinute: 45,
};

const admission: AdmitRequest = {
  runId: 'run-1',
  phase: 'development',
  envelope: { calls: 12, tokens: 40_000, costMicroUsd: 0 },
  limits,
  leaseTtlMs: 360_000,
  durationMs: 180_000,
  recordTtlSeconds: 86_400,
  oneTime: false,
};

const reserveRequest = (lease: RunLease, reservationId = 'call-1') => ({
  lease,
  reservationId,
  role: 'hypothesis' as const,
  requestBytes: 500,
  tokenBound: 2_000,
  costMicroUsd: 0,
  limits,
});

async function admitted(ledger: ReturnType<typeof createRunLedger>): Promise<RunLease> {
  const result = await ledger.admit(admission);
  if (result.outcome !== 'OK') throw new Error(result.outcome);
  return result.lease;
}

beforeEach(async () => {
  await redis.flushall();
});

describe('paid ledger verification (in-memory emulation)', () => {
  it('passes every check that will be run against hosted Redis, inside its own namespace', async () => {
    const contest = `${contestKeyPrefix('rulezero-agentathon-2026')}budget`;
    await redis.hset(contest, 'calls_total', '7');
    const report = await verifyRunLedger(runner, 'local');
    expect(Object.entries(report.checks).filter(([, ok]) => !ok)).toEqual([]);
    expect(Object.keys(report.checks)).toHaveLength(28);
    expect(report.keysTouched.every((key) => key.startsWith('rz:verify:local:'))).toBe(true);
    expect(await redis.hgetall(contest)).toEqual({ calls_total: '7' });
    for (const key of await redis.keys('rz:verify:*')) {
      const ttl = await redis.ttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(600);
    }
  }, 60_000);
});

describe('paid ledger client', () => {
  const prefix = contestKeyPrefix('test-contest');

  it('keeps contest counters without expiry and run records with one', async () => {
    const ledger = createRunLedger(runner, prefix);
    const lease = await admitted(ledger);
    expect((await ledger.reserve(reserveRequest(lease))).outcome).toBe('OK');
    expect(await redis.ttl(ledger.keys.budget)).toBe(-1);
    expect(await redis.ttl(ledger.keys.fence)).toBe(-1);
    for (const key of [ledger.keys.run('run-1'), ledger.keys.calls('run-1')]) {
      expect(await redis.ttl(key)).toBeGreaterThan(86_000);
    }
  });

  it('keeps a one-time claim without expiry, and writes none for an ordinary admission', async () => {
    const ledger = createRunLedger(runner, prefix);
    const ordinary = await admitted(ledger);
    expect(await redis.exists(ledger.keys.ownerClaim('run-1'))).toBe(0);
    await ledger.finalize(ordinary);
    expect((await ledger.admit({ ...admission, runId: 'run-2', oneTime: true })).outcome).toBe('OK');
    expect(await redis.ttl(ledger.keys.ownerClaim('run-2'))).toBe(-1);
  });

  it('binds a permit to its reservation and makes it unchangeable', async () => {
    const ledger = createRunLedger(runner, prefix);
    const result = await ledger.reserve(reserveRequest(await admitted(ledger)));
    if (result.outcome !== 'OK') throw new Error(result.outcome);
    expect(result.permit).toEqual({
      runId: 'run-1',
      reservationId: 'call-1',
      role: 'hypothesis',
      maxRequestBytes: 500,
    });
    expect(Object.isFrozen(result.permit)).toBe(true);
    // Another ledger instance never issued it.
    expect(createRunLedger(runner, prefix).redeem(result.permit)).toBe(false);
  });

  it('survives a restart: a new instance sees the same charge and cannot reuse the reservation', async () => {
    const first = createRunLedger(runner, prefix);
    const lease = await admitted(first);
    await first.reserve(reserveRequest(lease));
    const second = createRunLedger(runner, prefix);
    expect((await second.reserve(reserveRequest(lease))).outcome).toBe('DUPLICATE');
    expect((await second.admit(admission)).outcome).toBe('DUPLICATE');
    expect((await second.admit({ ...admission, runId: 'run-2' })).outcome).toBe('BUSY');
    expect(await redis.hget(second.keys.budget, 'calls_total')).toBe('12');
  });

  it.each([
    ['an error', () => Promise.reject(new Error('down'))],
    ['an unexpected reply', () => Promise.resolve(1)],
    ['a malformed admission reply', () => Promise.resolve('OK:0')],
  ])('refuses everything when storage returns %s', async (_label, run) => {
    const ledger = createRunLedger({ run }, prefix);
    const lease: RunLease = { runId: 'run-1', leaseToken: 'token', fence: 1 };
    expect(await ledger.admit(admission)).toEqual({ outcome: 'STORAGE_UNAVAILABLE' });
    expect(await ledger.reserve(reserveRequest(lease))).toEqual({ outcome: 'STORAGE_UNAVAILABLE' });
    expect(await ledger.settle(lease, 'call-1', { totalTokens: 1, costMicroUsd: null })).toBe('STORAGE_UNAVAILABLE');
    expect(await ledger.finalize(lease)).toBe('STORAGE_UNAVAILABLE');
  });

  it('keeps the charge, and issues no permit, when a successful reservation reply is lost', async () => {
    let lose = false;
    const lossy = createRunLedger(
      {
        run: async (script, keys, args) => {
          const reply = await runner.run(script, keys, args);
          if (lose) throw new Error('reply lost');
          return reply;
        },
      },
      prefix,
    );
    const lease = await admitted(lossy);
    lose = true;
    expect(await lossy.reserve(reserveRequest(lease))).toEqual({ outcome: 'STORAGE_UNAVAILABLE' });
    lose = false;
    expect((await lossy.reserve(reserveRequest(lease))).outcome).toBe('DUPLICATE');
    expect(await redis.hget(lossy.keys.run('run-1'), 'used_calls')).toBe('1');
  });

  it('rejects unsafe identifiers, numbers and timings before reaching storage', async () => {
    const ledger = createRunLedger(runner, prefix);
    const lease: RunLease = { runId: 'run-1', leaseToken: 'token', fence: 1 };
    await expect(ledger.admit({ ...admission, runId: 'a|b' })).rejects.toThrow(RangeError);
    await expect(ledger.admit({ ...admission, envelope: { calls: 0, tokens: 1, costMicroUsd: 0 } })).rejects.toThrow(
      RangeError,
    );
    await expect(ledger.admit({ ...admission, leaseTtlMs: 1_000 })).rejects.toThrow(RangeError);
    await expect(ledger.admit({ ...admission, recordTtlSeconds: 360 })).rejects.toThrow(RangeError);
    await expect(ledger.reserve({ ...reserveRequest(lease), tokenBound: 0.5 })).rejects.toThrow(RangeError);
    await expect(ledger.reserve({ ...reserveRequest(lease), reservationId: 'a:b' })).rejects.toThrow(RangeError);
    await expect(ledger.settle(lease, 'call-1', { totalTokens: -1, costMicroUsd: null })).rejects.toThrow(RangeError);
    expect(await redis.keys('*')).toEqual([]);
  });

  it('stops the Phase 0 prototype from ever writing contest keys', () => {
    expect(() => createLedger(runner, prefix)).toThrow(RangeError);
  });
});
