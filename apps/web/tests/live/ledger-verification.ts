// TEST ONLY, never deployed. Exercises every paid-ledger script against whatever Redis the runner
// reaches. It runs offline against the emulation, and against Upstash only when the owner starts
// `pnpm test:redis:live`. Isolation: the guard refuses any key outside `rz:verify:<id>:`, and the
// scripts touch only the keys they are passed. No model or target is contacted.
import { randomUUID } from 'node:crypto';
import type { AdmitRequest, ContestLimits, ReserveCall, RunLease, Settlement } from '../../src/server/ports/budget';
import type { ScriptRunner } from '../../src/server/ports/script-runner';
import { createRunLedger } from '../../src/server/infrastructure/redis/run-ledger';

export const VERIFY_PREFIX_ROOT = 'rz:verify:';
const CLEANUP_TTL_SECONDS = 600;
const SHORT_MS = 1_500;

const READ_FIELD = `return redis.call('HGET', KEYS[1], ARGV[1]) or ''`;
const READ_KEY = `return redis.call('GET', KEYS[1]) or ''`;
const SET_PAUSED = `redis.call('SET', KEYS[1], '1', 'EX', tonumber(ARGV[1])) return 'OK'`;
const DELETE_KEY = `redis.call('DEL', KEYS[1]) return 'OK'`;
// The number itself is returned: Lua versions disagree on how `tostring` writes it.
const READ_TTL = `return redis.call('TTL', KEYS[1])`;
const EXPIRE_ALL = `
for i = 1, #KEYS do redis.call('EXPIRE', KEYS[i], tonumber(ARGV[1])) end
return 'OK'
`;

const ROOMY: ContestLimits = {
  phaseCalls: 100,
  globalCalls: 100,
  phaseCostMicroUsd: 1_000_000,
  globalCostMicroUsd: 1_000_000,
  requestsPerMinute: 45,
};

export type Sleep = (ms: number) => Promise<void>;

const sleepFor: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export interface VerificationReport {
  readonly passed: boolean;
  /** One boolean per property. Nothing else is reported, so no stored value can be printed. */
  readonly checks: Readonly<Record<string, boolean>>;
  readonly keysTouched: readonly string[];
}

export async function verifyRunLedger(
  runner: ScriptRunner,
  verificationId: string,
  sleep: Sleep = sleepFor,
): Promise<VerificationReport> {
  const root = `${VERIFY_PREFIX_ROOT}${verificationId}:`;
  const touched = new Set<string>();
  const guarded: ScriptRunner = {
    run(script, keys, args) {
      if (!keys.every((key) => key.startsWith(root))) {
        return Promise.reject(new Error('verification may not touch keys outside its namespace'));
      }
      for (const key of keys) touched.add(key);
      return runner.run(script, keys, args);
    },
  };
  const checks: Record<string, boolean> = {};

  /** Each property gets its own namespace so one cannot satisfy or break another. */
  function space(name: string, limits: Partial<ContestLimits> = {}) {
    const ledger = createRunLedger(guarded, `${root}${name}:`);
    const merged = { ...ROOMY, ...limits };
    const admit = (patch: Partial<AdmitRequest> = {}) =>
      ledger.admit({
        runId: randomUUID(),
        phase: 'development',
        envelope: { calls: 12, tokens: 40_000, costMicroUsd: 1_000 },
        limits: merged,
        leaseTtlMs: 60_000,
        durationMs: 30_000,
        recordTtlSeconds: CLEANUP_TTL_SECONDS,
        oneTime: false,
        ...patch,
      });
    const admitted = async (patch: Partial<AdmitRequest> = {}): Promise<RunLease> => {
      const result = await admit(patch);
      if (result.outcome !== 'OK') throw new Error(`setup admission refused: ${result.outcome}`);
      return result.lease;
    };
    const reserve = (lease: RunLease, reservationId: string, patch: Partial<ReserveCall> = {}) =>
      ledger.reserve({
        lease,
        reservationId,
        role: 'discovery',
        requestBytes: 100,
        tokenBound: 1_000,
        costMicroUsd: 10,
        limits: merged,
        ...patch,
      });
    const budget = async (field: string) => String(await guarded.run(READ_FIELD, [ledger.keys.budget], [field]));
    const record = async (runId: string, field: string) =>
      String(await guarded.run(READ_FIELD, [ledger.keys.run(runId)], [field]));
    const paused = async () => String(await guarded.run(READ_KEY, [ledger.keys.paused], [])) === '1';
    return { ledger, admit, admitted, reserve, budget, record, paused };
  }

  const count = (results: { outcome: string }[], wanted: string) =>
    results.filter((result) => result.outcome === wanted).length;

  try {
    {
      const s = space('admission');
      const results = await Promise.all(Array.from({ length: 10 }, () => s.admit()));
      checks['concurrentAdmissionGivesOneLease'] = count(results, 'OK') === 1 && count(results, 'BUSY') === 9;
      checks['admissionChargesTheWholeEnvelope'] =
        (await s.budget('calls_total')) === '12' &&
        (await s.budget('calls_development')) === '12' &&
        (await s.budget('cost_total')) === '1000';
    }
    {
      const s = space('readmission');
      const runId = randomUUID();
      const lease = await s.admitted({ runId });
      const first = await s.ledger.finalize(lease);
      const again = await s.admit({ runId });
      checks['aRunIdIsAdmittedOnce'] = first === 'OK' && again.outcome === 'DUPLICATE';
    }
    {
      const s = space('duplicates');
      const lease = await s.admitted();
      const results = await Promise.all(Array.from({ length: 8 }, () => s.reserve(lease, 'same-id')));
      const permits = results.flatMap((result) => (result.outcome === 'OK' ? [result.permit] : []));
      const [permit] = permits;
      checks['concurrentDuplicateReservationGivesOnePermit'] =
        permits.length === 1 &&
        count(results, 'DUPLICATE') === 7 &&
        permit !== undefined &&
        !s.ledger.redeem({ ...permit }) &&
        s.ledger.redeem(permit) &&
        !s.ledger.redeem(permit);
    }
    {
      const s = space('runcap');
      const lease = await s.admitted();
      const results = await Promise.all(Array.from({ length: 20 }, (_, i) => s.reserve(lease, `id-${i}`)));
      checks['concurrentReservationsStopAtTheRunCap'] = count(results, 'OK') === 12 && count(results, 'RUN_CAP') === 8;
      checks['reservationsDoNotChargeTheContestTwice'] = (await s.budget('calls_total')) === '12';
    }
    {
      const s = space('tokens');
      const lease = await s.admitted({ envelope: { calls: 12, tokens: 2_500, costMicroUsd: 1_000 } });
      const held = await Promise.all([s.reserve(lease, 'a'), s.reserve(lease, 'b'), s.reserve(lease, 'c')]);
      checks['concurrentReservationsStopAtTheTokenCap'] = count(held, 'OK') === 2 && count(held, 'TOKEN_CAP') === 1;
    }
    {
      const s = space('runcost');
      const lease = await s.admitted({ envelope: { calls: 12, tokens: 40_000, costMicroUsd: 15 } });
      const outcomes = [await s.reserve(lease, 'a'), await s.reserve(lease, 'b')].map((r) => r.outcome);
      checks['reservationsStopAtTheRunCostEnvelope'] = outcomes.join() === 'OK,RUN_COST_CAP';
    }
    {
      const s = space('expiry');
      const stale = await s.admitted({ leaseTtlMs: SHORT_MS, durationMs: SHORT_MS });
      const whileHeld = await s.admit();
      await sleep(SHORT_MS + 1_000);
      const expiredReserve = await s.reserve(stale, 'late');
      const expiredFinalize = await s.ledger.finalize(stale);
      checks['anExpiredLeaseKeepsItsWholeEnvelopeCharged'] =
        expiredReserve.outcome === 'LEASE_LOST' &&
        expiredFinalize === 'LEASE_LOST' &&
        (await s.budget('calls_total')) === '12';
      const next = await s.admitted();
      const staleReserve = await s.reserve(stale, 'later');
      const staleFinalize = await s.ledger.finalize(stale);
      const forged = await s.reserve({ ...next, fence: next.fence - 1 }, 'forged');
      const current = await s.reserve(next, 'fresh');
      checks['aStaleHolderCannotActOnTheNewLease'] =
        whileHeld.outcome === 'BUSY' &&
        next.fence > stale.fence &&
        staleReserve.outcome === 'LEASE_LOST' &&
        staleFinalize === 'LEASE_LOST' &&
        forged.outcome === 'LEASE_LOST' &&
        current.outcome === 'OK';
    }
    {
      const s = space('deadline');
      const lease = await s.admitted({ durationMs: SHORT_MS });
      const before = await s.reserve(lease, 'a');
      await sleep(SHORT_MS + 1_000);
      const after = await s.reserve(lease, 'b');
      checks['noReservationAfterTheRunDeadline'] = before.outcome === 'OK' && after.outcome === 'DEADLINE';
    }
    {
      const s = space('cancel');
      const lease = await s.admitted();
      const unknown = await s.ledger.cancel('no-such-run');
      const cancelled = await s.ledger.cancel(lease.runId);
      const after = await s.reserve(lease, 'a');
      checks['noReservationAfterCancellation'] =
        unknown === 'UNKNOWN_RUN' && cancelled === 'OK' && after.outcome === 'CANCELLED';
    }
    {
      const s = space('pause');
      const lease = await s.admitted();
      await guarded.run(SET_PAUSED, [s.ledger.keys.paused], [String(CLEANUP_TTL_SECONDS)]);
      const reserved = await s.reserve(lease, 'a');
      const another = await s.admit();
      checks['theRedisPauseFlagRefusesEverything'] = reserved.outcome === 'PAUSED' && another.outcome === 'PAUSED';
    }
    {
      const s = space('rate', { requestsPerMinute: 2 });
      const lease = await s.admitted();
      const results = await Promise.all([s.reserve(lease, 'a'), s.reserve(lease, 'b'), s.reserve(lease, 'c')]);
      checks['theRollingRequestLimitHolds'] = count(results, 'OK') === 2 && count(results, 'RATE_LIMIT') === 1;
    }
    {
      const phase = space('phasecap', { phaseCalls: 23 });
      const first = await phase.admitted();
      await phase.reserve(first, 'a');
      await phase.reserve(first, 'b');
      await phase.ledger.finalize(first);
      // 2 consumed: a further 12 fits, and after it keeps its envelope, 23 cannot take 12 more.
      const second = await phase.admitted({ leaseTtlMs: SHORT_MS, durationMs: SHORT_MS });
      await sleep(SHORT_MS + 1_000);
      const third = await phase.admit();
      checks['phaseCapCountsRetainedEnvelopes'] =
        second.fence > first.fence && third.outcome === 'PHASE_CAP' && (await phase.budget('calls_total')) === '14';
      const global = space('globalcap', { globalCalls: 11 });
      const phaseCost = space('phasecost', { phaseCostMicroUsd: 999 });
      const globalCost = space('globalcost', { globalCostMicroUsd: 999 });
      checks['admissionRefusesEveryContestCap'] =
        (await global.admit()).outcome === 'GLOBAL_CAP' &&
        (await phaseCost.admit()).outcome === 'PHASE_COST_CAP' &&
        (await globalCost.admit()).outcome === 'GLOBAL_COST_CAP' &&
        (await global.budget('calls_total')) === '';
    }
    {
      const s = space('lowered');
      const lease = await s.admitted();
      const lowered = await s.reserve(lease, 'a', { limits: { ...ROOMY, globalCalls: 11 } });
      checks['aCapLoweredAfterAdmissionStopsDispatch'] = lowered.outcome === 'GLOBAL_CAP';
    }
    {
      const s = space('settle');
      const lease = await s.admitted();
      await s.reserve(lease, 'known');
      await s.reserve(lease, 'unknown');
      const used: Settlement = { totalTokens: 300, costMicroUsd: null };
      const concurrent = await Promise.all(Array.from({ length: 5 }, () => s.ledger.settle(lease, 'known', used)));
      checks['concurrentSettlementAppliesOnce'] =
        concurrent.filter((o) => o === 'OK').length === 1 &&
        concurrent.filter((o) => o === 'DUPLICATE').length === 4 &&
        (await s.record(lease.runId, 'tokens')) === '1300';
      const none = await s.ledger.settle(lease, 'unknown', { totalTokens: null, costMicroUsd: null });
      const later = await s.ledger.settle(lease, 'unknown', { totalTokens: 1, costMicroUsd: null });
      checks['unknownUsageStaysCharged'] =
        none === 'OK' &&
        later === 'DUPLICATE' &&
        (await s.record(lease.runId, 'tokens')) === '1300' &&
        (await s.record(lease.runId, 'used_cost')) === '20' &&
        (await s.budget('calls_total')) === '12';
      checks['settlementRefusesAnotherIdentityOrCall'] =
        (await s.ledger.settle({ ...lease, leaseToken: 'other' }, 'known', used)) === 'LEASE_LOST' &&
        (await s.ledger.settle(lease, 'never-reserved', used)) === 'UNKNOWN_RESERVATION';
    }
    {
      const s = space('tokenover');
      const lease = await s.admitted();
      await s.reserve(lease, 'a');
      const outcome = await s.ledger.settle(lease, 'a', { totalTokens: 1_001, costMicroUsd: null });
      const after = await s.reserve(lease, 'b');
      checks['tokenOverageIsRecordedAndHaltsTheRun'] =
        outcome === 'OVERAGE' &&
        after.outcome === 'RUN_HALTED' &&
        (await s.record(lease.runId, 'tokens')) === '1001' &&
        !(await s.paused());
    }
    {
      const s = space('costover');
      const lease = await s.admitted();
      await s.reserve(lease, 'a');
      const outcome = await s.ledger.settle(lease, 'a', { totalTokens: 10, costMicroUsd: 25 });
      const after = await s.reserve(lease, 'b');
      const excess = (await s.budget('cost_total')) === '1015' && (await s.budget('cost_development')) === '1015';
      const refunded = await s.ledger.finalize(lease);
      checks['costOverageIsChargedAndPausesAllDispatch'] =
        outcome === 'OVERAGE' &&
        after.outcome === 'PAUSED' &&
        excess &&
        (await s.paused()) &&
        refunded === 'OK' &&
        // Only the never-reserved part returns: the 25 actually used stays.
        (await s.budget('cost_total')) === '25';
    }
    {
      const s = space('finalize');
      const lease = await s.admitted();
      await s.reserve(lease, 'a');
      await s.reserve(lease, 'b');
      await s.ledger.settle(lease, 'a', { totalTokens: 100, costMicroUsd: null });
      const results = await Promise.all(Array.from({ length: 5 }, () => s.ledger.finalize(lease)));
      const after = await s.reserve(lease, 'c');
      checks['finalizeReturnsUnusedCallsExactlyOnce'] =
        results.filter((o) => o === 'OK').length === 1 &&
        results.filter((o) => o === 'LEASE_LOST').length === 4 &&
        after.outcome === 'LEASE_LOST' &&
        // 'b' was never settled: it stays charged along with 'a'.
        (await s.budget('calls_total')) === '2' &&
        (await s.budget('cost_total')) === '20' &&
        (await s.record(lease.runId, 'state')) === 'CLOSED' &&
        (await s.admit()).outcome === 'OK';
    }
    {
      const s = space('onetime');
      const runId = randomUUID();
      const once = { runId, oneTime: true };
      const results = await Promise.all(Array.from({ length: 10 }, () => s.admit(once)));
      checks['concurrentOneTimeAdmissionHappensOnce'] =
        count(results, 'OK') === 1 && count(results, 'APPROVAL_USED') === 9 && (await s.budget('calls_total')) === '12';
      // Read before the cleanup below gives every test key an expiry.
      checks['theClaimHasNoExpiry'] = String(await guarded.run(READ_TTL, [s.ledger.keys.ownerClaim(runId)], [])) === '-1';
      const winner = results.flatMap((result) => (result.outcome === 'OK' ? [result.lease] : []))[0];
      const ended = winner === undefined ? 'no lease' : await s.ledger.finalize(winner);
      const afterEnd = await s.admit(once);
      // As when the run record reaches the end of its retention.
      await guarded.run(DELETE_KEY, [s.ledger.keys.run(runId)], []);
      const afterExpiry = await s.admit(once);
      checks['aUsedApprovalStaysUsedAfterTheRunAndItsRecord'] =
        ended === 'OK' &&
        afterEnd.outcome === 'APPROVAL_USED' &&
        afterExpiry.outcome === 'APPROVAL_USED' &&
        (await s.budget('calls_total')) === '0';
    }
    {
      const s = space('onetimerefused', { phaseCalls: 23 });
      const once = { runId: randomUUID(), oneTime: true };
      const holder = await s.admitted();
      const busy = await s.admit(once);
      await s.ledger.finalize(holder);
      const capped = await s.admit({ ...once, limits: { ...ROOMY, phaseCalls: 11 } });
      const accepted = await s.admit(once);
      checks['aRefusedAdmissionDoesNotUseTheApproval'] =
        busy.outcome === 'BUSY' && capped.outcome === 'PHASE_CAP' && accepted.outcome === 'OK';
    }
    {
      const s = space('onetimepause');
      const once = { runId: randomUUID(), oneTime: true };
      await guarded.run(SET_PAUSED, [s.ledger.keys.paused], [String(CLEANUP_TTL_SECONDS)]);
      const refused = await s.admit(once);
      await guarded.run(DELETE_KEY, [s.ledger.keys.paused], []);
      const lease = await s.admitted(once);
      await guarded.run(SET_PAUSED, [s.ledger.keys.paused], [String(CLEANUP_TTL_SECONDS)]);
      const reserved = await s.reserve(lease, 'a');
      checks['theRedisPauseFlagBeatsAnApprovalBeforeAndDuringTheRun'] =
        refused.outcome === 'PAUSED' && reserved.outcome === 'PAUSED';
    }
  } finally {
    // Test keys get an expiry, also after a failure part way through. A process that is killed
    // before this point can leave some without one, all under the verification prefix.
    if (touched.size > 0) await runner.run(EXPIRE_ALL, [...touched], [String(CLEANUP_TTL_SECONDS)]);
  }

  return { passed: Object.values(checks).every(Boolean), checks, keysTouched: [...touched] };
}
