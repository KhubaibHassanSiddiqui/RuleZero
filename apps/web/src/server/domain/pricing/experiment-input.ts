// Runtime form of contracts/experiment-input.schema.json and the MVP input domain (docs/05).
import { z } from 'zod';

export const AMOUNT_MIN_CENTS = 100;
export const AMOUNT_MAX_CENTS = 50_000;
export const AMOUNT_STEP_CENTS = 100;
export const MEMBERSHIPS = ['standard', 'gold'] as const;
export const REGIONS = ['domestic', 'international'] as const;

export const experimentInputSchema = z.strictObject({
  amountCents: z.number().int().min(AMOUNT_MIN_CENTS).max(AMOUNT_MAX_CENTS).multipleOf(AMOUNT_STEP_CENTS),
  membership: z.enum(MEMBERSHIPS),
  region: z.enum(REGIONS),
  weekend: z.boolean(),
});

export type ExperimentInput = Readonly<z.infer<typeof experimentInputSchema>>;

/** Canonical identity of an input: fixed field order, independent of object key order. */
export const inputFingerprint = (input: ExperimentInput): string =>
  `${input.amountCents}|${input.membership}|${input.region}|${input.weekend ? 1 : 0}`;

export const DOMAIN_AMOUNTS: readonly number[] = Object.freeze(
  Array.from(
    { length: (AMOUNT_MAX_CENTS - AMOUNT_MIN_CENTS) / AMOUNT_STEP_CENTS + 1 },
    (_, index) => AMOUNT_MIN_CENTS + index * AMOUNT_STEP_CENTS,
  ),
);

/** Every valid input, in a stable order (4,000 combinations). */
export function enumerateInputDomain(): ExperimentInput[] {
  return DOMAIN_AMOUNTS.flatMap((amountCents) =>
    MEMBERSHIPS.flatMap((membership) =>
      REGIONS.flatMap((region) =>
        [false, true].map((weekend) => ({ amountCents, membership, region, weekend })),
      ),
    ),
  );
}
