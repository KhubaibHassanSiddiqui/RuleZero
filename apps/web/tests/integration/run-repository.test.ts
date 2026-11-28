// Every run-state script, with the ledger's accounting, on the in-memory emulation. The same checks
// run against Upstash only in the owner-started live test. This does not prove behaviour there.
import { describe, expect, it } from 'vitest';
import { memoryRedis } from '../fakes/memory-redis';
import { verifyRunRepository } from '../live/repository-verification';

describe('run repository', () => {
  it('holds every fencing, state, quota and compatibility rule', async () => {
    const { runner } = memoryRedis();
    const report = await verifyRunRepository(runner, 'offline');
    expect(Object.entries(report.checks).filter(([, ok]) => !ok)).toEqual([]);
    expect(Object.keys(report.checks)).toHaveLength(38);
    expect(report.keysTouched.every((key) => key.startsWith('rz:verify:offline:'))).toBe(true);
  }, 30_000);
});
