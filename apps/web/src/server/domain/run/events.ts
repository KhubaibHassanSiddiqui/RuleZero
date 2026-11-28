// Runtime form of contracts/run-event.schema.json.
import { z } from 'zod';
import { observationSchema } from '../experiment/observation';
import { ruleModelSchema } from '../pricing/rule-model';
import { boundedText, dateTimeSchema, uuidSchema } from '../wire';
import { verificationSummarySchema } from './verification';

export const RUN_STATUSES = [
  'QUEUED',
  'DISCOVERING',
  'COLLECTING',
  'INFERRING',
  'CHALLENGING',
  'VERIFYING',
  'COMPLETE',
  'PARTIAL',
  'FAILED',
  'CANCELLED',
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export type TerminalStatus = Extract<RunStatus, 'COMPLETE' | 'PARTIAL' | 'FAILED' | 'CANCELLED'>;

const AGENT_ACTIONS = [
  'select_mapping',
  'unsupported',
  'propose_batch',
  'boundary_search',
  'interaction_sweep',
  'candidate_disagreement',
  'propose_models',
  'request_experiment',
  'fit_formula',
] as const;

const integer = (min: number, max: number) => z.number().int().min(min).max(max);
const cents = integer(0, 1_000_000);
const unknownable = (max: number) => integer(0, max).nullable();

const envelope = <T extends string, P extends z.ZodType>(type: T, payload: P) =>
  z.strictObject({
    runId: uuidSchema,
    seq: integer(1, 1_000),
    timestamp: dateTimeSchema,
    type: z.literal(type),
    payload,
  });

export const runEventSchema = z.discriminatedUnion('type', [
  envelope('run_started', z.strictObject({ mode: z.enum(['ui', 'api']) })),
  envelope('stage_changed', z.strictObject({ status: z.enum(RUN_STATUSES), round: integer(0, 3) })),
  envelope(
    'agent_decision',
    z.strictObject({
      role: z.enum(['discovery', 'experiment', 'hypothesis', 'adversarial']),
      action: z.enum(AGENT_ACTIONS),
      summary: boundedText(1, 200),
      correlationId: uuidSchema,
      modelAlias: boundedText(1, 80),
    }),
  ),
  envelope(
    'experiment_result',
    z.strictObject({ observation: observationSchema, correlationId: uuidSchema.nullable() }),
  ),
  envelope(
    'candidate_scored',
    z.strictObject({
      candidateId: uuidSchema,
      model: ruleModelSchema,
      matches: integer(0, 100),
      valid: integer(0, 100),
      totalResidualCents: integer(0, 100_000_000),
      complexity: integer(0, 100),
      evidenceIds: z.array(uuidSchema).max(70),
    }),
  ),
  envelope(
    'counterexample',
    z.strictObject({ candidateId: uuidSchema, observationId: uuidSchema, predictedCents: cents, actualCents: cents }),
  ),
  envelope('model_frozen', z.strictObject({ modelHash: z.string().regex(/^[a-f0-9]{64}$/), model: ruleModelSchema })),
  envelope('verification_progress', z.strictObject({ summary: verificationSummarySchema })),
  envelope(
    'usage_updated',
    z.strictObject({
      calls: integer(0, 15),
      inputTokens: unknownable(1_000_000),
      outputTokens: unknownable(1_000_000),
      totalTokens: unknownable(1_000_000),
      costMicrousd: unknownable(1_000_000_000),
      costSource: z.enum(['provider', 'estimated', 'unknown']),
    }),
  ),
  envelope(
    'run_ended',
    z.strictObject({
      status: z.enum(['COMPLETE', 'PARTIAL', 'FAILED', 'CANCELLED']),
      errorCode: boundedText(1, 80).nullable(),
    }),
  ),
  envelope('warning', z.strictObject({ code: boundedText(1, 80), message: boundedText(1, 240) })),
]);

export type RunEvent = z.infer<typeof runEventSchema>;
export type RunEventType = RunEvent['type'];
export type EventPayload<T extends RunEventType> = Extract<RunEvent, { type: T }>['payload'];
