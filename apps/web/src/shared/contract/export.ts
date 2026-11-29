// Runtime form of contracts/run-export.schema.json, and of the parts of it that a finished run
// stores as its report. The export holds no address, token, owner, cost, prompt or model reply.
import { z } from 'zod';
import { anyObservationSchema } from './observation';
import { anyInputSchema, anyModelSchema } from './any-domain';
import { domainSchema } from './quote-model';
import { boundedText, dateTimeSchema, uuidSchema } from './wire';
import { runSnapshotSchema } from './snapshot';
import { verificationSummarySchema } from './verification-summary';

export const MAX_EXPORT_BYTES = 1_048_576;

const integer = (min: number, max: number) => z.number().int().min(min).max(max);
const count = integer(0, 100);
const holdoutCount = integer(0, 30);
const round = integer(0, 3);
const cents = integer(0, 1_000_000);
const difference = integer(-1_000_000, 1_000_000);
const tokens = integer(0, 1_000_000).nullable();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const residual = integer(0, 100_000_000);
const fit = z.strictObject({ matches: count, total: count });
const text = (max: number) => z.string().refine((value) => Array.from(value).length <= max, 'too long');

export const candidateInfoSchema = z.strictObject({
  candidateId: uuidSchema,
  modelHash: hash,
  model: anyModelSchema,
  round,
  agentStatedLimitations: z.array(boundedText(1, 200)).max(8),
});

export type CandidateInfo = z.infer<typeof candidateInfoSchema>;

const scoreSchema = z.strictObject({
  matches: count,
  total: count,
  totalResidualCents: residual,
  complexity: count,
  evidenceIds: z.array(uuidSchema).max(70),
});

const rankingSchema = z.strictObject({
  round,
  after: z.enum(['PROPOSAL', 'CHALLENGE', 'EXPLORATION']),
  order: z
    .array(z.strictObject({ candidateId: uuidSchema, matches: count, total: count, residualCents: residual }))
    .max(3),
});

const challengeSchema = z.strictObject({
  round,
  candidateId: uuidSchema,
  freshProbes: count,
  mismatches: count,
  outcome: z.enum(['COUNTEREXAMPLE', 'NO_COUNTEREXAMPLE', 'INCONCLUSIVE']),
});

const counterexampleSchema = z.strictObject({
  candidateId: uuidSchema,
  observationId: uuidSchema,
  predictedCents: cents,
  actualCents: cents,
});

const revisionSchema = z.strictObject({
  round,
  fromCandidateId: uuidSchema,
  newCandidateIds: z.array(uuidSchema).max(3),
  openMismatches: count,
  fitBefore: fit,
  fitAfter: fit,
});

const frozenSchema = z.strictObject({
  modelHash: hash,
  model: anyModelSchema,
  candidateId: uuidSchema.nullable(),
  trainingFit: fit.nullable(),
  challenged: z.boolean().nullable(),
  statement: text(300).nullable(),
});

export const attemptInfoSchema = z.strictObject({
  observation: anyObservationSchema,
  attempt: z.enum(['FIRST', 'RETRY', 'REPEAT']),
  purpose: boundedText(1, 160),
});

export type AttemptInfo = z.infer<typeof attemptInfoSchema>;

const distributionSchema = z.strictObject({
  stratified: holdoutCount,
  boundary: holdoutCount,
  uniform: holdoutCount,
});

/** Chosen after the freeze, and stored before the first holdout submission. */
export const holdoutPlanSchema = z.strictObject({
  seed: boundedText(1, 128),
  distribution: distributionSchema,
  planned: holdoutCount,
});

export type HoldoutPlanInfo = z.infer<typeof holdoutPlanSchema>;

const differenceSchema = z.strictObject({
  observationId: uuidSchema,
  input: anyInputSchema,
  predictedCents: cents,
  actualCents: cents,
  differenceCents: difference,
});

const verificationDetailSchema = z.strictObject({
  summary: verificationSummarySchema.nullable(),
  ...holdoutPlanSchema.shape,
  missing: holdoutCount.nullable(),
  submissions: holdoutCount.nullable(),
  differences: z.array(differenceSchema).max(30),
  errorsByCode: z
    .record(z.string(), holdoutCount)
    .refine((value) => Object.keys(value).length <= 20, 'too many codes'),
  stopReason: text(80).nullable(),
  lowMatch: z.boolean().nullable(),
});

export const manualComparisonSchema = z.strictObject({
  observation: anyObservationSchema,
  predictedCents: cents,
  differenceCents: difference.nullable(),
  match: z.boolean().nullable(),
});

export type ManualComparison = z.infer<typeof manualComparisonSchema>;

const callSchema = z.strictObject({
  correlationId: uuidSchema,
  role: z.enum(['discovery', 'experiment', 'hypothesis', 'adversarial']),
  modelAlias: boundedText(1, 80),
  durationMs: integer(0, 180_000),
  inputTokens: tokens,
  outputTokens: tokens,
  totalTokens: tokens,
  outcome: boundedText(1, 80),
  rejection: text(80).nullable(),
  repair: z.boolean(),
});

export const runLimitsInfoSchema = z.strictObject({
  modelCalls: integer(1, 15),
  reportedTokens: integer(1, 50_000),
  targetAttempts: integer(1, 100),
  holdoutAttempts: holdoutCount,
  refinementRounds: integer(1, 3),
  durationMs: integer(1_000, 180_000),
  manualComparisons: integer(0, 5),
});

export type RunLimitsInfo = z.infer<typeof runLimitsInfoSchema>;

/** What finalization stores for the export, beyond what was persisted while the run worked. */
export const runReportSchema = z.strictObject({
  rankings: z.array(rankingSchema).max(20),
  challenges: z.array(challengeSchema).max(3),
  revisions: z.array(revisionSchema).max(3),
  frozen: frozenSchema.nullable(),
  verification: verificationDetailSchema.nullable(),
  calls: z.array(callSchema).max(15),
});

export type StoredReport = z.infer<typeof runReportSchema>;

export const runExportSchema = z.strictObject({
  exportVersion: z.literal(1),
  generatedAt: dateTimeSchema,
  /** False when the run ended without writing its report, as after an interruption. */
  reportAvailable: z.boolean(),
  run: runSnapshotSchema,
  domain: z.union([domainSchema, z.strictObject({
    amountCents: z.strictObject({ min: z.literal(100), max: z.literal(50_000), step: z.literal(100) }),
    membership: z.tuple([z.literal('standard'), z.literal('gold')]),
    region: z.tuple([z.literal('domestic'), z.literal('international')]),
    weekend: z.tuple([z.literal(false), z.literal(true)]),
  })]),
  limits: runLimitsInfoSchema,
  candidates: z.array(z.strictObject({ ...candidateInfoSchema.shape, score: scoreSchema.nullable() })).max(9),
  rankings: runReportSchema.shape.rankings,
  challenges: runReportSchema.shape.challenges,
  counterexamples: z.array(counterexampleSchema).max(70),
  revisions: runReportSchema.shape.revisions,
  frozen: runReportSchema.shape.frozen,
  observations: z.array(attemptInfoSchema).max(100),
  verification: runReportSchema.shape.verification,
  manualComparisons: z.array(manualComparisonSchema).max(5),
  calls: runReportSchema.shape.calls,
});

export type RunExport = z.infer<typeof runExportSchema>;
