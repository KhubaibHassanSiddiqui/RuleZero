// Turns a RuleModelV1 into sentences. This is presentation only: it follows the semantics of
// docs/05, is deterministic, evaluates nothing, and is always shown beside the model's JSON.
import type { Predicate, RuleModel } from '../../shared/contract/rule-model';
import { formatBps, formatCents } from '../format';

const AMOUNT_WORDS = {
  eq: 'is exactly',
  gte: 'is at least',
  lte: 'is at most',
  gt: 'is more than',
  lt: 'is less than',
} as const;

export function predicateText(predicate: Predicate): string {
  switch (predicate.field) {
    case 'amountCents':
      return `the amount ${AMOUNT_WORDS[predicate.op]} ${formatCents(predicate.value)}`;
    case 'membership':
      return `membership is ${predicate.value}`;
    case 'region':
      return `region is ${predicate.value}`;
    case 'weekend':
      return predicate.value ? 'the order is on a weekend' : 'the order is not on a weekend';
  }
}

export const conditionText = (when: readonly Predicate[]): string =>
  when.length === 0 ? 'Always' : `When ${when.map(predicateText).join(' and ')}`;

export interface RuleLine {
  readonly id: string;
  readonly condition: string;
  readonly effect: string;
}

export interface RuleDescription {
  readonly discounts: readonly RuleLine[];
  readonly surcharges: readonly RuleLine[];
  readonly cap: string;
}

export function describeModel(model: RuleModel): RuleDescription {
  return {
    discounts: model.discountRules.map((rule) => ({
      id: rule.id,
      condition: conditionText(rule.when),
      effect: `discount ${formatBps(rule.discountBps)}`,
    })),
    surcharges: model.surchargeRules.map((rule) => ({
      id: rule.id,
      condition: conditionText(rule.when),
      effect: `add ${formatCents(rule.surchargeCents)} after discounts`,
    })),
    cap:
      model.discountCapBps === null
        ? 'No explicit discount cap: the summed discount never exceeds 100%.'
        : `The summed discount is capped at ${formatBps(model.discountCapBps)}.`,
  };
}

/** The fixed order of evaluation, the same for every model. */
export const EVALUATION_ORDER: readonly string[] = [
  'Every matching discount is added together, then capped.',
  'The discount is applied once and rounded half-up to the cent.',
  'Every matching surcharge is added after the discount.',
  'A price outside $0.00 to $10,000.00 is rejected, not clamped.',
];

export const ruleCount = (model: RuleModel): number => model.discountRules.length + model.surchargeRules.length;

export const modelJson = (model: RuleModel): string => JSON.stringify(model, null, 2);

const sorted = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, entry]) => [key, sorted(entry)]),
  );
};

/** Exact equality of two stored models, independent of key order. */
export const sameModel = (a: RuleModel, b: RuleModel): boolean =>
  JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
