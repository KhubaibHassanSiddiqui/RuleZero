// The fence grows for the life of the contest namespace: every admission and manual comparison
// advances it. Every test namespace starts at zero, so these start it high enough that the replies
// carry numbers of several digits. Emulated Redis, scripted model replies.
import { describe, expect, it } from 'vitest';
import { createRunLedger } from '../../src/server/infrastructure/redis/run-ledger';
import { createApiHarness, signedIn } from '../fakes/api-harness';
import { memoryRedis } from '../fakes/memory-redis';
import { order } from '../fakes/scripted-agents';

/** The next fence handed out is one higher. */
const LAST_FENCES = [3, 8, 9, 99, 12_344];

describe('admission with a fence of several digits', () => {
  it.each(LAST_FENCES)('is read by the ledger after fence %i', async (last) => {
    const { redis, runner } = memoryRedis();
    const prefix = `rz:v2:fence-ledger-${last}:`;
    await redis.set(`${prefix}fence`, String(last));
    const ledger = createRunLedger(runner, prefix);
    const admission = await ledger.admit({
      runId: 'run-with-a-late-fence',
      phase: 'development',
      envelope: { calls: 12, tokens: 40_000, costMicroUsd: 0 },
      limits: { phaseCalls: 100, globalCalls: 100, phaseCostMicroUsd: 0, globalCostMicroUsd: 0, requestsPerMinute: 45 },
      leaseTtlMs: 60_000,
      durationMs: 30_000,
      recordTtlSeconds: 600,
      oneTime: false,
    });
    expect(admission).toMatchObject({ outcome: 'OK', lease: { fence: last + 1 } });
    if (admission.outcome !== 'OK') return;
    // The lease it returned is the one the script holds, so the run can be closed and refunded.
    expect(await ledger.finalize(admission.lease)).toBe('OK');
    expect(await redis.hget(`${prefix}budget`, 'calls_total')).toBe('0');
  });

  it.each(LAST_FENCES)('runs and compares through the API after fence %i', async (last) => {
    const harness = createApiHarness();
    await harness.redis.set(`${harness.prefix}fence`, String(last));
    const client = await signedIn(harness);
    const id = await client.queued();
    const executed = await client.execute(id);
    expect(executed.status, executed.text).toBe(200);
    expect(executed.json).toMatchObject({ status: 'COMPLETE', errorCode: null });
    // Only the calls that were made stay charged, and the lock is free.
    expect(await harness.budget('calls_total')).toBe(7);
    expect(await harness.redis.exists(`${harness.prefix}active`)).toBe(0);

    const compared = await client.compare(id, order(10));
    expect(compared.status, compared.text).toBe(200);
    expect(await harness.redis.get(`${harness.prefix}fence`)).toBe(String(last + 2));
    expect(await harness.redis.exists(`${harness.prefix}active`)).toBe(0);
  }, 30_000);
});
