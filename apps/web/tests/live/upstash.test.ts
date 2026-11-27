// Opt-in: runs the admission probe against real Upstash using isolated TTL keys.
// Run only with owner approval: pnpm test:redis:live
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseStorageEnv } from '../../src/server/config/env';
import { readProbeCalls, runConcurrencyProbe } from '../../src/server/infrastructure/redis/probe';
import { createUpstash } from '../../src/server/infrastructure/redis/upstash';

describe('hosted Redis', () => {
  it('admits atomically and persists across separate clients', async () => {
    const env = parseStorageEnv(process.env);
    if (!env.ok) throw new Error(`Missing or invalid: ${env.invalid.join(', ')}`);
    const probeId = randomUUID();
    const report = await runConcurrencyProbe(createUpstash(env.config).runner, probeId);
    expect(report).toMatchObject({ passed: true });
    expect(await readProbeCalls(createUpstash(env.config).runner, probeId)).toBe('12');
  }, 60_000);
});
