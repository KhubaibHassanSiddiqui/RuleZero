import { beforeEach, describe, expect, it } from 'vitest';
import { createLedger, type LedgerLimits, type ReserveRequest } from '../../src/server/infrastructure/redis/admission';
import { runConcurrencyProbe } from '../../src/server/infrastructure/redis/probe';
import { memoryRedis } from '../fakes/memory-redis';

const limits: LedgerLimits = {
  runCalls: 3,
  phaseCalls: 5,
  globalCalls: 8,
  phaseCostMicroUsd: 100,
  globalCostMicroUsd: 150,
  requestsPerMinute: 45,
};

const { redis, runner } = memoryRedis();
const ledger = createLedger(runner, 'rz:test:');

const admit = (leaseToken: string, phase: 'development' | 'judging' = 'development') =>
  ledger.admit({ leaseToken, ttlMs: 60_000, phase, envelopeCalls: 1, limits });

const reserve = (reservationId: string, overrides: Partial<ReserveRequest> = {}) =>
  ledger.reserve({
    runId: 'run-1',
    leaseToken: 'lease-a',
    reservationId,
    phase: 'development',
    costMicroUsd: 10,
    runTtlSeconds: 60,
    limits,
    ...overrides,
  });

const budget = () => redis.hgetall(ledger.keys.budget);

beforeEach(async () => {
  await redis.flushall();
});

describe('admission ledger scripts (in-memory emulation)', () => {
  it('admits one lease at a time and only the owner releases it', async () => {
    expect(await Promise.all([admit('lease-a'), admit('lease-b')])).toEqual(['OK', 'BUSY']);
    expect(await ledger.release('lease-b')).toBe('LEASE_LOST');
    expect(await ledger.release('lease-a')).toBe('OK');
    expect(await admit('lease-b')).toBe('OK');
  });

  it('refuses admission and reservation while paused', async () => {
    await admit('lease-a');
    await redis.set(ledger.keys.paused, '1');
    expect(await reserve('r1')).toBe('PAUSED');
    expect(await admit('lease-b')).toBe('PAUSED');
  });

  it('refuses a writer that does not hold the lease', async () => {
    expect(await reserve('r1')).toBe('LEASE_LOST');
    await admit('lease-a');
    expect(await reserve('r1', { leaseToken: 'stale' })).toBe('LEASE_LOST');
    expect(await budget()).toEqual({});
  });

  it('consumes each reservation once', async () => {
    await admit('lease-a');
    expect(await reserve('r1')).toBe('OK');
    expect(await reserve('r1')).toBe('DUPLICATE');
    expect(await budget()).toMatchObject({ calls_total: '1', calls_development: '1', cost_total: '10', cost_development: '10' });
  });

  it('enforces the run cap without charging refusals', async () => {
    await admit('lease-a');
    for (const id of ['r1', 'r2', 'r3']) expect(await reserve(id)).toBe('OK');
    expect(await reserve('r4')).toBe('RUN_CAP');
    expect(await budget()).toMatchObject({ calls_total: '3', cost_total: '30' });
  });

  it('keeps phase and global call counters across runs and phases', async () => {
    const roomy = { ...limits, runCalls: 100, phaseCostMicroUsd: 1_000, globalCostMicroUsd: 1_000 };
    await admit('lease-a');
    for (let i = 0; i < 5; i += 1) expect(await reserve(`d${i}`, { limits: roomy })).toBe('OK');
    expect(await reserve('d5', { limits: roomy })).toBe('PHASE_CAP');
    await ledger.release('lease-a');
    expect(await admit('lease-a')).toBe('PHASE_CAP');
    expect(await admit('lease-a', 'judging')).toBe('OK');
    for (let i = 0; i < 3; i += 1) expect(await reserve(`j${i}`, { phase: 'judging', limits: roomy })).toBe('OK');
    expect(await reserve('j3', { phase: 'judging', limits: roomy })).toBe('GLOBAL_CAP');
  });

  it('enforces phase and global cost caps', async () => {
    await admit('lease-a');
    expect(await reserve('r1', { costMicroUsd: 101 })).toBe('PHASE_COST_CAP');
    expect(await reserve('r2', { costMicroUsd: 100 })).toBe('OK');
    expect(await reserve('j1', { costMicroUsd: 51, phase: 'judging' })).toBe('GLOBAL_COST_CAP');
    expect(await reserve('j2', { costMicroUsd: 50, phase: 'judging' })).toBe('OK');
  });

  it('enforces the rolling request limit', async () => {
    await admit('lease-a');
    const tight = { ...limits, requestsPerMinute: 2 };
    expect(await reserve('r1', { limits: tight })).toBe('OK');
    expect(await reserve('r2', { limits: tight })).toBe('OK');
    expect(await reserve('r3', { limits: tight })).toBe('RATE_LIMIT');
  });

  it('fails closed on storage errors and unexpected replies', async () => {
    const down = createLedger({ run: () => Promise.reject(new Error('down')) }, 'rz:test:');
    const odd = createLedger({ run: () => Promise.resolve(1) }, 'rz:test:');
    const request = { leaseToken: 'a', ttlMs: 1, phase: 'development' as const, envelopeCalls: 1, limits };
    expect(await down.admit(request)).toBe('STORAGE_UNAVAILABLE');
    expect(await odd.admit(request)).toBe('STORAGE_UNAVAILABLE');
  });

  it('rejects unsafe identifiers and numbers before reaching storage', async () => {
    await expect(reserve('a:b')).rejects.toThrow(RangeError);
    await expect(reserve('r1', { costMicroUsd: 0.5 })).rejects.toThrow(RangeError);
    await expect(reserve('r1', { costMicroUsd: -1 })).rejects.toThrow(RangeError);
  });

  it('passes the same probe used against hosted Redis without touching contest keys', async () => {
    expect(await runConcurrencyProbe(runner, 'local')).toMatchObject({ passed: true });
    expect(await redis.keys('rz:v2:*')).toEqual([]);
  });
});
