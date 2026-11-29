// The versioned export of one finished run (contracts/run-export.schema.json), built only from what
// was stored. A run that ended without a report still exports its evidence, and says so.
import { pricingInput } from '../../shared/contract/any-domain';
import type { QuoteDomain } from '../../shared/contract/quote-model';
import { predictCents } from '../domain/pricing/evaluate';
import { AMOUNT_MAX_CENTS, AMOUNT_MIN_CENTS, AMOUNT_STEP_CENTS } from '../domain/pricing/experiment-input';
import {
  runExportSchema,
  runReportSchema,
  type RunExport,
  type RunLimitsInfo,
  type StoredReport,
} from '../domain/run/export';
import type { RunEvent } from '../domain/run/events';
import type { RunEvidence } from '../ports/run-repository';
import { toSnapshot } from './run-view';

const DEFAULT_LIMITS: RunLimitsInfo = {
  modelCalls: 12,
  reportedTokens: 40_000,
  targetAttempts: 100,
  holdoutAttempts: 30,
  refinementRounds: 3,
  durationMs: 180_000,
  manualComparisons: 5,
};

function storedReport(text: string | null): StoredReport | null {
  if (text === null) return null;
  return runReportSchema.parse(JSON.parse(text) as unknown);
}

const ofType = <T extends RunEvent['type']>(events: readonly RunEvent[], type: T) =>
  events.filter((event): event is Extract<RunEvent, { type: T }> => event.type === type);

/** For an interrupted verification: recomputed from the frozen model and the stored observations. */
function interruptedVerification(evidence: RunEvidence): StoredReport['verification'] {
  const { run, attempts } = evidence;
  const { holdoutPlan, frozenModel } = run;
  // Recomputed only for the first rule language; another's stored summary is still in the snapshot.
  if (!holdoutPlan || frozenModel?.schemaVersion !== 1) return null;
  const holdout = attempts.flatMap(({ observation }) =>
    observation.phase === 'HOLDOUT' ? [{ ...observation, input: pricingInput(observation.input) }] : [],
  );
  const differences = holdout.flatMap((observation) => {
    if (observation.status !== 'OK') return [];
    const predictedCents = predictCents(frozenModel, observation.input);
    const { id: observationId, input, actualCents } = observation;
    return predictedCents === actualCents
      ? []
      : [{ observationId, input, predictedCents, actualCents, differenceCents: predictedCents - actualCents }];
  });
  const errorsByCode: Record<string, number> = {};
  for (const { errorCode } of holdout) {
    if (errorCode !== null) errorsByCode[errorCode] = Math.min(30, (errorsByCode[errorCode] ?? 0) + 1);
  }
  return {
    summary: run.verification,
    ...holdoutPlan,
    missing: null,
    submissions: null,
    differences: differences.slice(0, 30),
    errorsByCode,
    stopReason: null,
    lowMatch: null,
  };
}

export function buildExport(
  evidence: RunEvidence,
  publicTargetUrl: string,
  nowMs: number,
  /** The input domain of a registered application; the first language's when absent. */
  quoteDomain?: QuoteDomain,
): RunExport {
  const { run, events } = evidence;
  const report = storedReport(evidence.report);
  // A report written for a run that could not finish cleanly holds nothing, and counts as absent.
  const reportAvailable = report !== null && run.errorCode !== 'STORAGE_UNAVAILABLE' && run.errorCode !== 'INTERNAL';
  const scores = new Map(
    ofType(events, 'candidate_scored').map(({ payload }) => [payload.candidateId, payload] as const),
  );
  const frozen =
    report?.frozen ??
    (run.frozenModel && run.modelHash
      ? {
          modelHash: run.modelHash,
          model: run.frozenModel,
          candidateId: null,
          trainingFit: null,
          challenged: null,
          statement: null,
        }
      : null);

  return runExportSchema.parse({
    exportVersion: 1,
    generatedAt: new Date(nowMs).toISOString(),
    reportAvailable,
    run: toSnapshot(run, publicTargetUrl),
    domain: quoteDomain ?? {
      amountCents: { min: AMOUNT_MIN_CENTS, max: AMOUNT_MAX_CENTS, step: AMOUNT_STEP_CENTS },
      membership: ['standard', 'gold'],
      region: ['domestic', 'international'],
      weekend: [false, true],
    },
    limits: run.limits ?? DEFAULT_LIMITS,
    candidates: evidence.candidates.map((candidate) => {
      const score = scores.get(candidate.candidateId);
      return {
        ...candidate,
        score: score
          ? {
              matches: score.matches,
              total: score.valid,
              totalResidualCents: score.totalResidualCents,
              complexity: score.complexity,
              evidenceIds: score.evidenceIds,
            }
          : null,
      };
    }),
    rankings: report?.rankings ?? [],
    challenges: report?.challenges ?? [],
    counterexamples: ofType(events, 'counterexample').map((event) => event.payload),
    revisions: report?.revisions ?? [],
    frozen,
    observations: evidence.attempts,
    verification: report?.verification ?? interruptedVerification(evidence),
    manualComparisons: evidence.manual,
    calls: report?.calls ?? [],
  });
}
