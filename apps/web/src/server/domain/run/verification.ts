// Runtime form of contracts/verification-summary.schema.json and its arithmetic. Only successful
// comparisons enter the accuracy denominator.
import { z } from 'zod';
import { categoryKey } from '../pricing/holdout';
import { AMOUNT_MAX_CENTS, AMOUNT_MIN_CENTS, type ExperimentInput } from '../pricing/experiment-input';

export const MIN_SUFFICIENT_COMPARISONS = 20;
/** docs/05: a demonstration target, never a proof. */
export const LOW_MATCH_BELOW = 0.9;

const count = z.number().int().min(0).max(30);
const amount = z.number().int().min(AMOUNT_MIN_CENTS).max(AMOUNT_MAX_CENTS).nullable();

export const verificationSummarySchema = z.strictObject({
  attempted: count,
  valid: count,
  passed: count,
  failed: count,
  targetErrors: count,
  accuracy: z.number().min(0).max(1).nullable(),
  maeCents: z.number().min(0).nullable(),
  maxErrorCents: z.number().int().min(0).max(1_000_000).nullable(),
  coverage: z.strictObject({
    categoryCombinations: z.number().int().min(0).max(8),
    minAmountCents: amount,
    maxAmountCents: amount,
  }),
  sufficientEvidence: z.boolean(),
});

export type VerificationSummary = z.infer<typeof verificationSummarySchema>;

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
