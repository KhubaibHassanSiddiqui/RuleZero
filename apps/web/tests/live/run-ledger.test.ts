// Opt-in: the paid-ledger scripts on real Upstash, in an isolated namespace whose keys expire.
// Run only with owner approval: pnpm test:redis:live apps/web/tests/live/run-ledger.test.ts
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseStorageEnv } from '../../src/server/config/env';
import { contestKeyPrefix } from '../../src/server/infrastructure/redis/run-ledger';
import { createUpstash } from '../../src/server/infrastructure/redis/upstash';
import { VERIFY_PREFIX_ROOT, verifyRunLedger } from './ledger-verification';

const READ_COUNTERS = `return cjson.encode(redis.call('HGETALL', KEYS[1]))`;

describe('paid ledger on hosted Redis', () => {
  it('holds every refusal and accounting rule, and leaves the contest counters alone', async () => {
    const env = parseStorageEnv(process.env);
    if (!env.ok) throw new Error(`Missing or invalid: ${env.invalid.join(', ')}`);
    const { runner } = createUpstash(env.config);
    // Read only, and compared as a boolean so that no counter is ever printed.
    const contestBudget = [`${contestKeyPrefix(env.config.CONTEST_NAMESPACE)}budget`];
    const before = String(await runner.run(READ_COUNTERS, contestBudget, []));

    const report = await verifyRunLedger(runner, randomUUID());

    const after = String(await runner.run(READ_COUNTERS, contestBudget, []));
    for (const [name, ok] of Object.entries(report.checks)) process.stdout.write(`${ok ? 'PASS' : 'FAIL'} ${name}\n`);
    process.stdout.write(
      `checks ${Object.values(report.checks).filter(Boolean).length}/${Object.keys(report.checks).length}, ` +
        `test keys ${report.keysTouched.length}, all under ${VERIFY_PREFIX_ROOT}: ` +
        `${report.keysTouched.every((key) => key.startsWith(VERIFY_PREFIX_ROOT))}, ` +
        `contest counters unchanged: ${before === after}\n`,
    );
    expect(report.passed).toBe(true);
    expect(before === after).toBe(true);
  }, 120_000);
});
