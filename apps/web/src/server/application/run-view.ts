// What the owner of a run may see of it, and the repair of a run whose invocation is gone.
import type { RunSnapshot } from '../domain/run/snapshot';
import { runSnapshotSchema, withoutCost } from '../domain/run/snapshot';
import { isActiveStatus } from '../domain/run/state';
import type { ReconcileOutcome, RunRepository, StoredRun } from '../ports/run-repository';
import { baseLimitations, endingFor, interruptedLimitations } from './endings';

/** The server-side record never leaves as it is: this names every field that may. */
export function toSnapshot(run: StoredRun, publicTargetUrl: string): RunSnapshot {
  const allowed = run.limits?.manualComparisons ?? 5;
  return runSnapshotSchema.parse({
    runId: run.runId,
    targetUrl: publicTargetUrl,
    mode: run.mode,
    status: run.status,
    round: run.round,
    latestSeq: run.latestSeq,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    endedAt: run.endedAt,
    cancelRequested: run.cancelRequested,
    targetAttempts: run.targetAttempts,
    validTrainingObservations: run.validTrainingObservations,
    candidateCount: run.candidateCount,
    counterexampleCount: run.counterexampleCount,
    usage: withoutCost(run.usage),
    frozenModel: run.frozenModel,
    modelHash: run.modelHash,
    verification: run.verification,
    manualRemaining: Math.max(0, allowed - run.manualUsed),
    limitations: run.limitations.length > 0 ? run.limitations : [...baseLimitations(run.targetUrl)],
    errorCode: run.errorCode,
  });
}

/** True for a run that says it is executing while the lease it was admitted with is gone. */
export const isAbandoned = (run: StoredRun): boolean => isActiveStatus(run.status) && !run.leaseHeld;

/**
 * Ends an abandoned run. It is never resumed, and nothing it admitted is given back. The script
 * checks the lease again, so a run that is still alive is left alone.
 */
export async function reconcileRun(
  repository: RunRepository,
  run: StoredRun,
  ownerHash: string,
  nowMs: number,
): Promise<ReconcileOutcome> {
  const attempt = (latestSeq: number) => {
    const ending = (status: 'CANCELLED' | 'PARTIAL' | 'FAILED') =>
      endingFor(run.runId, latestSeq, run.round, status, 'INTERRUPTED', nowMs);
    return repository.reconcile({
      runId: run.runId,
      ownerHash,
      nowIso: new Date(nowMs).toISOString(),
      firstSeq: latestSeq + 1,
      cancelled: ending('CANCELLED'),
      partial: ending('PARTIAL'),
      failed: ending('FAILED'),
      limitations: interruptedLimitations(run.targetUrl),
    });
  };
  const first = await attempt(run.latestSeq);
  return first.outcome === 'SEQUENCE' ? attempt(first.latestSeq) : first;
}
