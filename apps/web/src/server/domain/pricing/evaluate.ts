// Pure RuleModelV1 evaluation, in the order docs/05 defines. Integer cents and basis points,
// BigInt for the multiplication, no I/O and no generated code.
import { experimentInputSchema, type ExperimentInput } from './experiment-input';
import { matchesAmount, type Predicate, type ValidRuleModel } from './rule-model';

export const MAX_PRICE_CENTS = 1_000_000;
const BPS_SCALE = 10_000n;

export class PriceOutOfRangeError extends Error {
  override readonly name = 'PriceOutOfRangeError';
  constructor() {
    super('price is outside the supported range');
  }
}

/** round-half-up(amount × (10000 − bps) / 10000), rounding once. */
export function discountedCents(amountCents: number, appliedBps: number): number {
  const numerator = BigInt(amountCents) * (BPS_SCALE - BigInt(appliedBps));
  return Number((numerator + BPS_SCALE / 2n) / BPS_SCALE);
}

/** Rejects, rather than clamps, a result outside 0..1,000,000 cents. */
export function withinOutputLimit(cents: number): number {
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_PRICE_CENTS) throw new PriceOutOfRangeError();
  return cents;
}

function matches(predicate: Predicate, input: ExperimentInput): boolean {
  switch (predicate.field) {
    case 'amountCents':
      return matchesAmount(predicate, input.amountCents);
    case 'membership':
      return input.membership === predicate.value;
    case 'region':
      return input.region === predicate.value;
    case 'weekend':
      return input.weekend === predicate.value;
  }
}

const applies = (rule: { when: readonly Predicate[] }, input: ExperimentInput): boolean =>
  rule.when.every((predicate) => matches(predicate, input));

export interface Evaluation {
  finalCents: number;
  appliedDiscountBps: number;
  surchargeCents: number;
  matchedRuleIds: string[];
}

export function evaluateRuleModel(model: ValidRuleModel, untrustedInput: ExperimentInput): Evaluation {
  const input = experimentInputSchema.parse(untrustedInput);
  const discounts = model.discountRules.filter((rule) => applies(rule, input));
  const surcharges = model.surchargeRules.filter((rule) => applies(rule, input));
  const summedBps = discounts.reduce((total, rule) => total + rule.discountBps, 0);
  const appliedDiscountBps = Math.min(summedBps, 10_000, model.discountCapBps ?? 10_000);
  const surchargeCents = surcharges.reduce((total, rule) => total + rule.surchargeCents, 0);
  return {
    finalCents: withinOutputLimit(discountedCents(input.amountCents, appliedDiscountBps) + surchargeCents),
    appliedDiscountBps,
    surchargeCents,
    matchedRuleIds: [...discounts, ...surcharges].map((rule) => rule.id),
  };
}

export const predictCents = (model: ValidRuleModel, input: ExperimentInput): number =>
  evaluateRuleModel(model, input).finalCents;
