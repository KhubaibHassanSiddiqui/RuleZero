// Runtime form of contracts/observation.schema.json.
import { z } from 'zod';
import { anyInputSchema } from './any-domain';
import { experimentInputSchema } from './experiment-input';
import { boundedText, dateTimeSchema, uuidSchema } from './wire';

export const MAX_DURATION_MS = 180_000;
export const PHASES = ['TRAIN', 'HOLDOUT', 'MANUAL'] as const;
export type ObservationPhase = (typeof PHASES)[number];

const observationWith = <S extends z.ZodType>(input: S) => {
  const shared = {
    id: uuidSchema,
    phase: z.enum(PHASES),
    input,
    durationMs: z.number().int().min(0).max(MAX_DURATION_MS),
    timestamp: dateTimeSchema,
  };
  return z.discriminatedUnion('status', [
    z.strictObject({
      ...shared,
      status: z.literal('OK'),
      actualCents: z.number().int().min(0).max(1_000_000),
      errorCode: z.null(),
    }),
    z.strictObject({
      ...shared,
      status: z.literal('ERROR'),
      actualCents: z.null(),
      errorCode: boundedText(1, 80),
    }),
  ]);
};

/** LegacyMart's observation. */
export const observationSchema = observationWith(experimentInputSchema);
/** A saved or transmitted one, of either rule language. `actualCents` is in the target's price units. */
export const anyObservationSchema = observationWith(anyInputSchema);
export type AnyObservation = Readonly<z.infer<typeof anyObservationSchema>>;

export type Observation = Readonly<z.infer<typeof observationSchema>>;
export type SuccessfulObservation = Extract<Observation, { status: 'OK' }>;

export const isSuccessful = (observation: Observation): observation is SuccessfulObservation =>
  observation.status === 'OK';
