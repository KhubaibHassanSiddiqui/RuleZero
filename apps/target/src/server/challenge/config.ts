// Bounded settings of one LegacyMart challenge (docs/03). Target-only: the web app must never
// import this.
import { z } from 'zod';

const wholeUnits = (min: number, max: number) => ({ min, max, step: 100 });

/** Basis points and cents, always in whole percent or whole dollars. */
export const CONFIG_BOUNDS = {
  goldDiscountBps: wholeUnits(0, 2_000),
  bulkThresholdCents: wholeUnits(5_000, 40_000),
  bulkDiscountBps: wholeUnits(0, 1_500),
  weekendGoldBonusBps: wholeUnits(0, 1_000),
  internationalSurchargeCents: wholeUnits(0, 2_500),
  discountCapBps: wholeUnits(500, 4_000),
} as const;

const bounded = ({ min, max, step }: { min: number; max: number; step: number }) =>
  z.number().int().min(min).max(max).multipleOf(step);

export const challengeConfigSchema = z.strictObject({
  goldDiscountBps: bounded(CONFIG_BOUNDS.goldDiscountBps),
  bulkThresholdCents: bounded(CONFIG_BOUNDS.bulkThresholdCents),
  bulkDiscountBps: bounded(CONFIG_BOUNDS.bulkDiscountBps),
  weekendGoldBonusBps: bounded(CONFIG_BOUNDS.weekendGoldBonusBps),
  internationalSurchargeCents: bounded(CONFIG_BOUNDS.internationalSurchargeCents),
  internationalExcludesDiscounts: z.boolean(),
  /** null means no cap. */
  discountCapBps: bounded(CONFIG_BOUNDS.discountCapBps).nullable(),
});

export type ChallengeConfig = Readonly<z.infer<typeof challengeConfigSchema>>;

export type ConfigField = keyof ChallengeConfig;

export const CONFIG_FIELDS = Object.keys(challengeConfigSchema.shape) as ConfigField[];
