// Runtime form of contracts/verification-summary.schema.json and the two thresholds that say how much
// a summary shows. The arithmetic that builds a summary stays on the server.
import { z } from 'zod';
import { AMOUNT_MAX_CENTS, AMOUNT_MIN_CENTS } from './experiment-input';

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
