import { beforeEach, describe, expect, it } from 'vitest';
import { contendForLease, runLimitsProbe } from '../../src/server/infrastructure/redis/limits-probe';
import { memoryRedis } from '../fakes/memory-redis';

const { redis, runner } = memoryRedis();

beforeEach(async () => {
  await redis.flushall();
});

describe('limits probe (in-memory emulation)', () => {
  it('passes every refusal path and lease expiry without touching contest keys', async () => {
    const report = await runLimitsProbe(runner, 'local');
    expect(report.checks).toEqual({
      rateLimit: true,
      phaseCallCap: true,
      globalCallCap: true,
      phaseCostCap: true,
      globalCostCap: true,
      pause: true,
      leaseExpiryAndStaleWriter: true,
    });
    expect(report.passed).toBe(true);
    expect(await redis.keys('rz:v2:*')).toEqual([]);
  });

  it('fails when a lease does not expire', async () => {
    const report = await runLimitsProbe(runner, 'no-wait', () => Promise.resolve());
    expect(report.passed).toBe(false);
    expect(report.checks['leaseExpiryAndStaleWriter']).toBe(false);
  });

  it('fails every check when storage is unavailable', async () => {
    const down = { run: () => Promise.resolve('unexpected') };
    const report = await runLimitsProbe(down, 'down', () => Promise.resolve());
    expect(Object.values(report.checks)).toEqual(Array(7).fill(false));
  });

  it('lets exactly one contender take a shared lease', async () => {
    const outcomes = await Promise.all(Array.from({ length: 8 }, (_, i) => contendForLease(runner, 'shared', `t-${i}`)));
    expect(outcomes.filter((outcome) => outcome === 'OK')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome === 'BUSY')).toHaveLength(7);
  });
});
