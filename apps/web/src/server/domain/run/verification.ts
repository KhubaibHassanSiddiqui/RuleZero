// The arithmetic of a verification summary (contracts/verification-summary.schema.json). Only
// successful comparisons enter the accuracy denominator.
import { categoryKey } from '../pricing/holdout';
import type { ExperimentInput } from '../pricing/experiment-input';
import {
  MIN_SUFFICIENT_COMPARISONS,
  verificationSummarySchema,
  type VerificationSummary,
} from '../../../shared/contract/verification-summary';

export * from '../../../shared/contract/verification-summary';

/** The final result of one attempted holdout input. `actualCents` is null when the target failed. */
export interface HoldoutOutcome {
  readonly input: ExperimentInput;
  readonly observationId: string;
  readonly predictedCents: number;
  readonly actualCents: number | null;
  readonly errorCode: string | null;
}

export function summarizeHoldout(outcomes: readonly HoldoutOutcome[]): VerificationSummary {
  const valid = outcomes.flatMap((outcome) =>
    outcome.actualCents === null
      ? []
      : [{ input: outcome.input, error: Math.abs(outcome.predictedCents - outcome.actualCents) }],
  );
  const passed = valid.filter((entry) => entry.error === 0).length;
  const amounts = valid.map((entry) => entry.input.amountCents);
  const some = valid.length > 0;
  return verificationSummarySchema.parse({
    attempted: outcomes.length,
    valid: valid.length,
    passed,
    failed: valid.length - passed,
    targetErrors: outcomes.length - valid.length,
    accuracy: some ? passed / valid.length : null,
    maeCents: some ? valid.reduce((sum, entry) => sum + entry.error, 0) / valid.length : null,
    maxErrorCents: some ? Math.max(...valid.map((entry) => entry.error)) : null,
    coverage: {
      categoryCombinations: new Set(valid.map((entry) => categoryKey(entry.input))).size,
      minAmountCents: some ? Math.min(...amounts) : null,
      maxAmountCents: some ? Math.max(...amounts) : null,
    },
    sufficientEvidence: valid.length >= MIN_SUFFICIENT_COMPARISONS,
  });
}
