import { z } from 'zod';
import type { ScriptRunner } from '../../ports/script-runner';
import { CONTEST_PREFIX_ROOT } from './run-ledger';
import { ADMIT_SCRIPT, RELEASE_SCRIPT, RESERVE_SCRIPT } from './scripts';

export type BudgetPhase = 'development' | 'judging';

export interface LedgerLimits {
  readonly runCalls: number;
  readonly phaseCalls: number;
  readonly globalCalls: number;
  readonly phaseCostMicroUsd: number;
  readonly globalCostMicroUsd: number;
  readonly requestsPerMinute: number;
}

const outcomes = z.enum([
  'OK',
  'PAUSED',
  'BUSY',
  'LEASE_LOST',
  'DUPLICATE',
  'RUN_CAP',
  'PHASE_CAP',
  'GLOBAL_CAP',
  'PHASE_COST_CAP',
  'GLOBAL_COST_CAP',
  'RATE_LIMIT',
]);

/** STORAGE_UNAVAILABLE covers errors and unexpected replies: callers must treat it as refusal. */
export type LedgerOutcome = z.infer<typeof outcomes> | 'STORAGE_UNAVAILABLE';

const ID = /^[A-Za-z0-9-]{1,64}$/;

function assertId(...ids: string[]): void {
  if (!ids.every((id) => ID.test(id))) throw new RangeError('invalid ledger identifier');
}

function assertCounts(...values: number[]): void {
  if (!values.every((v) => Number.isSafeInteger(v) && v >= 0)) throw new RangeError('invalid ledger number');
}

export interface ReserveRequest {
  readonly runId: string;
  readonly leaseToken: string;
  readonly reservationId: string;
  readonly phase: BudgetPhase;
  /** Conservative cost reserved before dispatch. Phase 3 computes it from verified rates. */
  readonly costMicroUsd: number;
  readonly runTtlSeconds: number;
  readonly limits: LedgerLimits;
}

/**
 * The Phase 0 prototype, kept only for the temporary diagnostic probes; paid calls use
 * `run-ledger.ts`. It is removed with the diagnostic routes.
 */
export function createLedger(runner: ScriptRunner, keyPrefix: string) {
  if (keyPrefix.startsWith(CONTEST_PREFIX_ROOT)) {
    throw new RangeError('the prototype ledger may not use contest keys');
  }
  const keys = {
    active: `${keyPrefix}active`,
    budget: `${keyPrefix}budget`,
    paused: `${keyPrefix}paused`,
    rate: `${keyPrefix}rate:gateway`,
    runCalls: (runId: string) => `${keyPrefix}calls:${runId}`,
  };

  async function execute(script: string, scriptKeys: string[], args: (string | number)[]): Promise<LedgerOutcome> {
    try {
      const reply = outcomes.safeParse(await runner.run(script, scriptKeys, args.map(String)));
      return reply.success ? reply.data : 'STORAGE_UNAVAILABLE';
    } catch {
      return 'STORAGE_UNAVAILABLE';
    }
  }

  return {
    keys,
    async admit(request: {
      leaseToken: string;
      ttlMs: number;
      phase: BudgetPhase;
      envelopeCalls: number;
      limits: LedgerLimits;
    }): Promise<LedgerOutcome> {
      const { leaseToken, ttlMs, phase, envelopeCalls, limits } = request;
      assertId(leaseToken);
      assertCounts(ttlMs, envelopeCalls, limits.phaseCalls, limits.globalCalls);
      return execute(
        ADMIT_SCRIPT,
        [keys.active, keys.budget, keys.paused],
        [leaseToken, ttlMs, phase, envelopeCalls, limits.phaseCalls, limits.globalCalls],
      );
    },
    async reserve(request: ReserveRequest): Promise<LedgerOutcome> {
      const { runId, leaseToken, reservationId, phase, costMicroUsd, runTtlSeconds, limits } = request;
      assertId(runId, leaseToken, reservationId);
      assertCounts(
        costMicroUsd,
        runTtlSeconds,
        limits.runCalls,
        limits.phaseCalls,
        limits.globalCalls,
        limits.phaseCostMicroUsd,
        limits.globalCostMicroUsd,
        limits.requestsPerMinute,
      );
      return execute(
        RESERVE_SCRIPT,
        [keys.active, keys.budget, keys.runCalls(runId), keys.rate, keys.paused],
        [
          leaseToken,
          reservationId,
          phase,
          limits.runCalls,
          limits.phaseCalls,
          limits.globalCalls,
          costMicroUsd,
          limits.phaseCostMicroUsd,
          limits.globalCostMicroUsd,
          limits.requestsPerMinute,
          runTtlSeconds,
          `${runId}:${reservationId}`,
        ],
      );
    },
    async release(leaseToken: string): Promise<LedgerOutcome> {
      assertId(leaseToken);
      return execute(RELEASE_SCRIPT, [keys.active], [leaseToken]);
    },
  };
}
