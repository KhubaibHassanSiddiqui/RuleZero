// Runtime forms of contracts/run-snapshot.schema.json and contracts/start-run.schema.json, and the
// one thing the public API never states: gateway cost.
import { z } from 'zod';
import { ruleModelSchema } from '../pricing/rule-model';
import { boundedText, dateTimeSchema, uuidSchema } from '../wire';
import { RUN_STATUSES } from './events';
import { verificationSummarySchema } from './verification';

const integer = (min: number, max: number) => z.number().int().min(min).max(max);
const unknownable = (max: number) => integer(0, max).nullable();

export const MAX_LIMITATIONS = 20;
export const MAX_LIMITATION_CHARS = 300;

export const runUsageSchema = z.strictObject({
  calls: integer(0, 15),
  inputTokens: unknownable(1_000_000),
  outputTokens: unknownable(1_000_000),
  totalTokens: unknownable(1_000_000),
  costMicrousd: unknownable(1_000_000_000),
  costSource: z.enum(['provider', 'estimated', 'unknown']),
});

export type RunUsage = z.infer<typeof runUsageSchema>;

/** Gateway cost is private (owner decision): publicly it is always unknown, never zero. */
export const withoutCost = (usage: RunUsage): RunUsage => ({ ...usage, costMicrousd: null, costSource: 'unknown' });

export const NO_USAGE: RunUsage = Object.freeze({
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  costMicrousd: null,
  costSource: 'unknown',
});

export const runSnapshotSchema = z.strictObject({
  runId: uuidSchema,
  targetUrl: boundedText(1, 512),
  mode: z.enum(['ui', 'api']),
  status: z.enum(RUN_STATUSES),
  round: integer(0, 3),
  latestSeq: integer(0, 1_000),
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
  endedAt: dateTimeSchema.nullable(),
  cancelRequested: z.boolean(),
  targetAttempts: integer(0, 100),
  validTrainingObservations: integer(0, 100),
  candidateCount: integer(0, 9),
  counterexampleCount: integer(0, 100),
  usage: runUsageSchema,
  frozenModel: ruleModelSchema.nullable(),
  modelHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  verification: verificationSummarySchema.nullable(),
  manualRemaining: integer(0, 5),
  limitations: z.array(boundedText(1, MAX_LIMITATION_CHARS)).max(MAX_LIMITATIONS),
  errorCode: boundedText(1, 80).nullable(),
});

export type RunSnapshot = z.infer<typeof runSnapshotSchema>;

/** `format: uri` and the exact target are checked by the target catalog, not here. */
export const startRunSchema = z.strictObject({
  targetUrl: boundedText(1, 512),
  mode: z.enum(['ui', 'api']),
});
