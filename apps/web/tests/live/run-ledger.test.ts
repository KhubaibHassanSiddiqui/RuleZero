// Opt-in: every ledger and run-state script on real Upstash, in an isolated namespace whose keys
// expire. Run only with owner approval: pnpm test:redis:live apps/web/tests/live/run-ledger.test.ts
// Contention is parallel REST requests from this one process, not separate Vercel instances.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseStorageEnv } from '../../src/server/config/env';
import { contestKeyPrefix } from '../../src/server/infrastructure/redis/run-ledger';
import { createUpstash } from '../../src/server/infrastructure/redis/upstash';
import { compareContestState, ORDER_PROBE_READS, probeFieldOrder, readContestState } from './contest-state';
import { VERIFY_PREFIX_ROOT, verifyRunLedger, type VerificationReport } from './ledger-verification';
import { verifyRunRepository } from './repository-verification';

describe('paid ledger and run state on hosted Redis', () => {
  it('holds every refusal, fencing and accounting rule, and leaves the contest state alone', async () => {
    const env = parseStorageEnv(process.env);
    if (!env.ok) throw new Error(`Missing or invalid: ${env.invalid.join(', ')}`);
    const { runner } = createUpstash(env.config);
    const prefix = contestKeyPrefix(env.config.CONTEST_NAMESPACE);
    const contestKeys = { budget: `${prefix}budget`, fence: `${prefix}fence` };
    // Before either suite, so no test is running. Reported only: it explains, and decides nothing.
    const reordered = await probeFieldOrder(runner, contestKeys.budget);
    process.stdout.write(`contest budget field order changed across ${ORDER_PROBE_READS} idle reads: ${reordered}\n`);
    const before = await readContestState(runner, contestKeys);

    const print = (suite: string, report: VerificationReport) => {
      for (const [name, ok] of Object.entries(report.checks)) process.stdout.write(`${ok ? 'PASS' : 'FAIL'} ${name}\n`);
      process.stdout.write(
        `${suite}: checks ${Object.values(report.checks).filter(Boolean).length}/${Object.keys(report.checks).length}, ` +
          `test keys ${report.keysTouched.length}, all under ${VERIFY_PREFIX_ROOT}: ` +
          `${report.keysTouched.every((key) => key.startsWith(VERIFY_PREFIX_ROOT))}\n`,
      );
    };
    const ledger = await verifyRunLedger(runner, randomUUID());
    print('ledger', ledger);
    const repository = await verifyRunRepository(runner, randomUUID());
    print('run state', repository);

    const contest = compareContestState(before, await readContestState(runner, contestKeys));
    process.stdout.write(`contest budget unchanged: ${contest.budgetUnchanged}\n`);
    process.stdout.write(`contest fence unchanged: ${contest.fenceUnchanged}\n`);
    expect(ledger.passed).toBe(true);
    expect(repository.passed).toBe(true);
    expect(contest).toEqual({ budgetUnchanged: true, fenceUnchanged: true });
  }, 300_000);
});
