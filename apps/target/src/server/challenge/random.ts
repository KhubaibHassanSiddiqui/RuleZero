// Random settings for "Instant Discovery", generated only here with the target's own secure
// randomness. Nothing about them is returned or logged: the caller receives an opaque link.
import { randomInt } from 'node:crypto';
import { CONFIG_BOUNDS, challengeConfigSchema, type ChallengeConfig } from './config';
import { redundantRules } from './oracle';

/** An integer from `min` to `max`, both included. */
export type RandomInt = (min: number, max: number) => number;

const secureInt: RandomInt = (min, max) => randomInt(min, max + 1);

const MAX_ATTEMPTS = 200;
/** A challenge needs something to discover: at least this many discounts that can be seen. */
const MIN_ACTIVE_DISCOUNTS = 2;

function candidate(random: RandomInt): unknown {
  const within = ({ min, max, step }: { min: number; max: number; step: number }) =>
    random(Math.ceil(min / step), Math.floor(max / step)) * step;
  /** Zero one time in four, otherwise a visible amount. */
  const optional = (bounds: { min: number; max: number; step: number }) =>
    random(0, 3) === 0 ? 0 : within({ ...bounds, min: bounds.step });
  return {
    goldDiscountBps: optional(CONFIG_BOUNDS.goldDiscountBps),
    bulkThresholdCents: within(CONFIG_BOUNDS.bulkThresholdCents),
    bulkDiscountBps: optional(CONFIG_BOUNDS.bulkDiscountBps),
    weekendGoldBonusBps: optional(CONFIG_BOUNDS.weekendGoldBonusBps),
    internationalSurchargeCents: optional(CONFIG_BOUNDS.internationalSurchargeCents),
    internationalExcludesDiscounts: random(0, 3) === 0,
    discountCapBps: random(0, 1) === 0 ? null : within(CONFIG_BOUNDS.discountCapBps),
  };
}

const activeDiscounts = (config: ChallengeConfig): number =>
  [config.goldDiscountBps, config.bulkDiscountBps, config.weekendGoldBonusBps].filter((value) => value > 0).length;

/** Every active rule of the result changes at least one quote somewhere in the input domain. */
export function randomChallengeConfig(random: RandomInt = secureInt): ChallengeConfig {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const parsed = challengeConfigSchema.safeParse(candidate(random));
    if (!parsed.success) continue;
    if (activeDiscounts(parsed.data) < MIN_ACTIVE_DISCOUNTS) continue;
    if (redundantRules(parsed.data).length === 0) return parsed.data;
  }
  throw new Error('no usable random settings');
}
