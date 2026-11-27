// Feasibility probe for every refusal path of the admission scripts, plus lease expiry. Same rules
// as probe.ts: isolated `rz:spike:` keys with a TTL, never the contest budget, no model calls.
import type { ScriptRunner } from '../../ports/script-runner';
import { createLedger, type LedgerLimits, type LedgerOutcome } from './admission';
import { PROBE_PREFIX_ROOT } from './probe';

const KEY_TTL_SECONDS = 600;
const SHORT_LEASE_MS = 1_000;

const SET_PAUSED = `redis.call('SET', KEYS[1], '1', 'EX', tonumber(ARGV[1])) return 'OK'`;
const EXPIRE_ALL = `
for i = 1, #KEYS do redis.call('EXPIRE', KEYS[i], tonumber(ARGV[1])) end
return 'OK'
`;

const ROOMY: LedgerLimits = {
  runCalls: 10,
  phaseCalls: 100,
  globalCalls: 100,
  phaseCostMicroUsd: 1_000,
  globalCostMicroUsd: 1_000,
  requestsPerMinute: 45,
};

export interface LimitsReport {
  readonly passed: boolean;
  readonly checks: Readonly<Record<string, boolean>>;
}

export type Sleep = (ms: number) => Promise<void>;

const sleepFor: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function runLimitsProbe(runner: ScriptRunner, probeId: string, sleep: Sleep = sleepFor): Promise<LimitsReport> {
  const checks: Record<string, boolean> = {};

  /** Each check gets its own namespace so one cannot satisfy or break another. */
  async function scenario(name: string, limits: Partial<LedgerLimits>, ttlMs = 60_000) {
    const ledger = createLedger(runner, `${PROBE_PREFIX_ROOT}${probeId}:limits:${name}:`);
    const merged = { ...ROOMY, ...limits };
    const admit = (leaseToken: string) =>
      ledger.admit({ leaseToken, ttlMs, phase: 'development', envelopeCalls: 1, limits: merged });
    const reserve = (reservationId: string, costMicroUsd = 1, leaseToken = 'owner') =>
      ledger.reserve({
        runId: 'probe-run',
        leaseToken,
        reservationId,
        phase: 'development',
        costMicroUsd,
        runTtlSeconds: KEY_TTL_SECONDS,
        limits: merged,
      });
    const cleanup = () =>
      runner.run(EXPIRE_ALL, [ledger.keys.budget, ledger.keys.runCalls('probe-run')], [String(KEY_TTL_SECONDS)]);
    return { ledger, admit, reserve, cleanup, firstAdmission: await admit('owner') };
  }

  async function expectSequence(
    name: string,
    limits: Partial<LedgerLimits>,
    steps: (s: Awaited<ReturnType<typeof scenario>>) => Promise<LedgerOutcome[]>,
    expected: LedgerOutcome[],
  ) {
    const current = await scenario(name, limits);
    const outcomes = [current.firstAdmission, ...(await steps(current))];
    await current.ledger.release('owner');
    await current.cleanup();
    checks[name] = outcomes.join() === ['OK', ...expected].join();
  }

  await expectSequence(
    'rateLimit',
    { requestsPerMinute: 2 },
    async (s) => [await s.reserve('a'), await s.reserve('b'), await s.reserve('c')],
    ['OK', 'OK', 'RATE_LIMIT'],
  );
  await expectSequence(
    'phaseCallCap',
    { phaseCalls: 1 },
    async (s) => {
      const used = [await s.reserve('a'), await s.reserve('b')];
      await s.ledger.release('owner');
      return [...used, await s.admit('owner')];
    },
    ['OK', 'PHASE_CAP', 'PHASE_CAP'],
  );
  await expectSequence(
    'globalCallCap',
    { globalCalls: 1 },
    async (s) => [await s.reserve('a'), await s.reserve('b')],
    ['OK', 'GLOBAL_CAP'],
  );
  await expectSequence(
    'phaseCostCap',
    { phaseCostMicroUsd: 10 },
    async (s) => [await s.reserve('a', 11), await s.reserve('b', 10), await s.reserve('c', 1)],
    ['PHASE_COST_CAP', 'OK', 'PHASE_COST_CAP'],
  );
  await expectSequence(
    'globalCostCap',
    { globalCostMicroUsd: 10 },
    async (s) => [await s.reserve('a', 11), await s.reserve('b', 10)],
    ['GLOBAL_COST_CAP', 'OK'],
  );
  await expectSequence(
    'pause',
    {},
    async (s) => {
      await runner.run(SET_PAUSED, [s.ledger.keys.paused], [String(KEY_TTL_SECONDS)]);
      return [await s.reserve('a'), await s.admit('second')];
    },
    ['PAUSED', 'PAUSED'],
  );

  const expiring = await scenario('leaseExpiry', {}, SHORT_LEASE_MS);
  const whileHeld = await expiring.admit('second');
  await sleep(SHORT_LEASE_MS + 600);
  const afterExpiry = await expiring.admit('second');
  const staleReserve = await expiring.reserve('late', 1, 'owner');
  const staleRelease = await expiring.ledger.release('owner');
  const newOwnerRelease = await expiring.ledger.release('second');
  await expiring.cleanup();
  checks['leaseExpiryAndStaleWriter'] =
    expiring.firstAdmission === 'OK' &&
    whileHeld === 'BUSY' &&
    afterExpiry === 'OK' &&
    staleReserve === 'LEASE_LOST' &&
    staleRelease === 'LEASE_LOST' &&
    newOwnerRelease === 'OK';

  return { passed: Object.values(checks).every(Boolean), checks };
}

/**
 * One admission attempt on a lease shared by separate invocations. The lease is deliberately not
 * released, so exactly one of several simultaneous callers may see OK.
 */
export function contendForLease(runner: ScriptRunner, probeId: string, leaseToken: string): Promise<LedgerOutcome> {
  return createLedger(runner, `${PROBE_PREFIX_ROOT}${probeId}:contend:`).admit({
    leaseToken,
    ttlMs: 60_000,
    phase: 'development',
    envelopeCalls: 1,
    limits: ROOMY,
  });
}
