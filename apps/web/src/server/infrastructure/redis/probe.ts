// Feasibility probe for the admission scripts. Uses an isolated, short-lived namespace and
// never touches the contest budget keys (`rz:v2:`). No model calls.
import type { ScriptRunner } from '../../ports/script-runner';
import { createLedger, type LedgerLimits, type LedgerOutcome } from './admission';

export const PROBE_PREFIX_ROOT = 'rz:spike:';
const PROBE_TTL_SECONDS = 600;

const EXPIRE_ALL = `
for i = 1, #KEYS do redis.call('EXPIRE', KEYS[i], tonumber(ARGV[1])) end
return 'OK'
`;
const READ_CALLS = `return redis.call('HGET', KEYS[1], 'calls_total') or '0'`;

const LIMITS: LedgerLimits = {
  runCalls: 12,
  phaseCalls: 100,
  globalCalls: 100,
  phaseCostMicroUsd: 1_000_000,
  globalCostMicroUsd: 1_000_000,
  requestsPerMinute: 45,
};

export interface ProbeReport {
  readonly passed: boolean;
  readonly admitted: number;
  readonly distinctReservationsAccepted: number;
  readonly duplicateReservationsAccepted: number;
  readonly staleWriterRefused: boolean;
}

const count = (results: LedgerOutcome[], wanted: LedgerOutcome) => results.filter((r) => r === wanted).length;

export async function runConcurrencyProbe(runner: ScriptRunner, probeId: string): Promise<ProbeReport> {
  const ledger = createLedger(runner, `${PROBE_PREFIX_ROOT}${probeId}:`);
  const runId = 'probe-run';
  const admissions = await Promise.all(
    Array.from({ length: 10 }, async (_, i) => {
      const token = `lease-${i}`;
      const outcome = await ledger.admit({ leaseToken: token, ttlMs: 60_000, phase: 'development', envelopeCalls: 1, limits: LIMITS });
      return { token, outcome };
    }),
  );
  const winner = admissions.find((a) => a.outcome === 'OK')?.token ?? 'none';
  const reserve = (reservationId: string, leaseToken = winner) =>
    ledger.reserve({ runId, leaseToken, reservationId, phase: 'development', costMicroUsd: 1, runTtlSeconds: PROBE_TTL_SECONDS, limits: LIMITS });

  const duplicates = await Promise.all(Array.from({ length: 8 }, () => reserve('same-id')));
  const distinct = await Promise.all(Array.from({ length: 20 }, (_, i) => reserve(`id-${i}`)));
  const stale = await reserve('stale', 'not-the-owner');
  const released = await ledger.release(winner);

  // Give the persisted budget hash a TTL so probe data cleans itself up.
  await runner.run(EXPIRE_ALL, [ledger.keys.budget, ledger.keys.runCalls(runId)], [String(PROBE_TTL_SECONDS)]);

  const admitted = count(admissions.map((a) => a.outcome), 'OK');
  const duplicateAccepted = count(duplicates, 'OK');
  const distinctAccepted = count(distinct, 'OK');
  return {
    passed:
      admitted === 1 &&
      count(admissions.map((a) => a.outcome), 'BUSY') === 9 &&
      duplicateAccepted === 1 &&
      distinctAccepted === LIMITS.runCalls - 1 &&
      stale === 'LEASE_LOST' &&
      released === 'OK',
    admitted,
    distinctReservationsAccepted: distinctAccepted,
    duplicateReservationsAccepted: duplicateAccepted,
    staleWriterRefused: stale === 'LEASE_LOST',
  };
}

/** Read the call counter a previous invocation persisted. */
export async function readProbeCalls(runner: ScriptRunner, probeId: string): Promise<string> {
  return String(await runner.run(READ_CALLS, [`${PROBE_PREFIX_ROOT}${probeId}:budget`], []));
}
