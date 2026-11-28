// The only ledger a paid dispatch may use. Permits are minted here, after Redis accepted the
// reservation, and each is redeemable once.
import { randomUUID } from 'node:crypto';
import {
  LEDGER_OUTCOMES,
  type Admission,
  type AdmitRequest,
  type BudgetLedger,
  type ContestLimits,
  type LedgerOutcome,
  type LedgerRefusal,
  type Reservation,
  type RunLease,
} from '../../ports/budget';
import type { CallPermit } from '../../ports/model';
import type { ScriptRunner } from '../../ports/script-runner';
import {
  ADMIT_RUN_SCRIPT,
  CANCEL_RUN_SCRIPT,
  FINALIZE_RUN_SCRIPT,
  RESERVE_CALL_SCRIPT,
  SETTLE_CALL_SCRIPT,
} from './run-ledger-scripts';

export const CONTEST_PREFIX_ROOT = 'rz:v2:';

/** Stable across deployments: changing it would reset the budget (docs/06). */
export const contestKeyPrefix = (namespace: string): string => `${CONTEST_PREFIX_ROOT}${namespace}:`;

const ID = /^[A-Za-z0-9-]{1,64}$/;

function assertId(...ids: string[]): void {
  if (!ids.every((id) => ID.test(id))) throw new RangeError('invalid ledger identifier');
}

function assertCounts(...values: number[]): void {
  if (!values.every((value) => Number.isSafeInteger(value) && value >= 0)) throw new RangeError('invalid ledger number');
}

function assertPositive(...values: number[]): void {
  assertCounts(...values);
  if (values.includes(0)) throw new RangeError('invalid ledger number');
}

const assertLimits = (limits: ContestLimits): void => {
  assertCounts(
    limits.phaseCalls,
    limits.globalCalls,
    limits.phaseCostMicroUsd,
    limits.globalCostMicroUsd,
    limits.requestsPerMinute,
  );
};

const asOutcome = (reply: unknown): LedgerOutcome =>
  LEDGER_OUTCOMES.find((outcome) => outcome === reply) ?? 'STORAGE_UNAVAILABLE';

export function createRunLedger(
  runner: ScriptRunner,
  keyPrefix: string,
  options: { newId?: () => string } = {},
): BudgetLedger & { readonly keys: ReturnType<typeof ledgerKeys> } {
  const newId = options.newId ?? randomUUID;
  const keys = ledgerKeys(keyPrefix);
  const issued = new WeakSet<CallPermit>();

  async function run(script: string, scriptKeys: string[], args: (string | number)[]): Promise<unknown> {
    try {
      return await runner.run(script, scriptKeys, args.map(String));
    } catch {
      // The reply was lost, so the write may or may not have happened. Both are safe: nothing is
      // dispatched, and anything Redis did charge stays charged.
      return undefined;
    }
  }

  return {
    keys,

    async admit(request: AdmitRequest): Promise<Admission> {
      const call = admissionCall(keys, request, newId());
      return call.read(await run(ADMIT_RUN_SCRIPT, [...call.keys, ...call.claimKeys], call.args));
    },

    async reserve(request): Promise<Reservation> {
      const { lease, reservationId, role, requestBytes, tokenBound, costMicroUsd, limits } = request;
      assertId(lease.runId, lease.leaseToken, reservationId);
      assertLimits(limits);
      assertPositive(lease.fence, requestBytes, tokenBound);
      assertCounts(costMicroUsd);
      const outcome = asOutcome(
        await run(
          RESERVE_CALL_SCRIPT,
          [keys.active, keys.budget, keys.paused, keys.run(lease.runId), keys.calls(lease.runId), keys.rate],
          [
            leaseIdentity(lease),
            reservationId,
            costMicroUsd,
            tokenBound,
            limits.requestsPerMinute,
            limits.phaseCalls,
            limits.globalCalls,
            limits.phaseCostMicroUsd,
            limits.globalCostMicroUsd,
            `${lease.runId}:${reservationId}`,
          ],
        ),
      );
      if (outcome !== 'OK') return { outcome };
      const permit: CallPermit = Object.freeze({ runId: lease.runId, reservationId, role, maxRequestBytes: requestBytes });
      issued.add(permit);
      return { outcome: 'OK', permit };
    },

    redeem: (permit) => issued.delete(permit),

    async settle(lease, reservationId, used) {
      assertId(lease.runId, lease.leaseToken, reservationId);
      assertCounts(...[used.totalTokens, used.costMicroUsd].filter((value) => value !== null));
      return asOutcome(
        await run(
          SETTLE_CALL_SCRIPT,
          [keys.run(lease.runId), keys.calls(lease.runId), keys.budget, keys.paused],
          [leaseIdentity(lease), reservationId, used.totalTokens ?? '', used.costMicroUsd ?? ''],
        ),
      );
    },

    async cancel(runId) {
      assertId(runId);
      return asOutcome(await run(CANCEL_RUN_SCRIPT, [keys.run(runId)], []));
    },

    async finalize(lease) {
      assertId(lease.runId, lease.leaseToken);
      return asOutcome(
        await run(FINALIZE_RUN_SCRIPT, [keys.active, keys.run(lease.runId), keys.budget], [leaseIdentity(lease)]),
      );
    },
  };
}

/**
 * The keys and arguments the ledger fragments of admission expect, and how their reply is read.
 * Shared with the API's admission, so both charge in exactly the same way.
 */
export function admissionCall(keys: ReturnType<typeof ledgerKeys>, request: AdmitRequest, leaseToken: string) {
  const { runId, phase, envelope, limits, leaseTtlMs, durationMs, recordTtlSeconds, oneTime } = request;
  assertId(runId, leaseToken);
  assertLimits(limits);
  assertPositive(envelope.calls, envelope.tokens, leaseTtlMs, durationMs, recordTtlSeconds);
  assertCounts(envelope.costMicroUsd);
  // The lease must outlive the work, and the record must outlive the lease.
  if (leaseTtlMs < durationMs || recordTtlSeconds * 1000 <= leaseTtlMs) throw new RangeError('invalid ledger timing');
  return {
    keys: [keys.active, keys.budget, keys.paused, keys.fence, keys.run(runId)],
    claimKeys: oneTime ? [keys.ownerClaim(runId)] : [],
    args: [
      runId,
      leaseToken,
      phase,
      leaseTtlMs,
      durationMs,
      envelope.calls,
      envelope.tokens,
      envelope.costMicroUsd,
      limits.phaseCalls,
      limits.globalCalls,
      limits.phaseCostMicroUsd,
      limits.globalCostMicroUsd,
      recordTtlSeconds,
    ] as (string | number)[],
    read(reply: unknown): Admission {
      const admitted = typeof reply === 'string' ? /^OK:([1-9]\d{0,14})$/.exec(reply) : null;
      if (!admitted) return { outcome: refusalOf(asOutcome(reply)) };
      return { outcome: 'OK', lease: Object.freeze({ runId, leaseToken, fence: Number(admitted[1]) }) };
    },
  };
}

export const leaseIdentity = (lease: RunLease): string => `${lease.fence}|${lease.runId}|${lease.leaseToken}`;

const refusalOf = (outcome: LedgerOutcome): LedgerRefusal => (outcome === 'OK' ? 'STORAGE_UNAVAILABLE' : outcome);

export function ledgerKeys(prefix: string) {
  return {
    active: `${prefix}active`,
    budget: `${prefix}budget`,
    paused: `${prefix}paused`,
    fence: `${prefix}fence`,
    rate: `${prefix}rate:gateway`,
    run: (runId: string) => `${prefix}run:${runId}`,
    ownerClaim: (runId: string) => `${prefix}owner-run:${runId}`,
    calls: (runId: string) => `${prefix}calls:${runId}`,
  };
}
