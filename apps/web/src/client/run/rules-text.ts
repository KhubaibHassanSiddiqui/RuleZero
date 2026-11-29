// Turns a RuleModelV1 into sentences. This is presentation only: it follows the semantics of
// docs/05, is deterministic, evaluates nothing, and is always shown beside the model's JSON.
import type { Predicate, RuleModel } from '../../shared/contract/rule-model';
import { isQuoteModel, type AnyModel } from '../../shared/contract/any-domain';
import type { QuoteModel } from '../../shared/contract/quote-model';
import type { TargetListing } from '../../shared/target-catalog';
import { formatBps, formatCents } from '../format';
import { formatUnits } from './presentation';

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

export const ruleCount = (model: AnyModel): number =>
  isQuoteModel(model)
    ? model.charges.length + model.adjustments.length
    : model.discountRules.length + model.surchargeRules.length;

/** The general language's rules in sentences, with the application's own input names. */
export function describeQuoteModel(
  model: QuoteModel,
  listing: Pick<TargetListing, 'labels' | 'currency'> | undefined,
): { readonly charges: readonly RuleLine[]; readonly adjustments: readonly RuleLine[] } {
  const name = (key: string) => listing?.labels[key] ?? key;
  const words = (predicate: QuoteModel['charges'][number]['when'][number]) =>
    typeof predicate.value === 'boolean'
      ? `${name(predicate.field)} is ${predicate.value ? 'on' : 'off'}`
      : `${name(predicate.field)} ${AMOUNT_WORDS[predicate.op]} ${String(predicate.value)}`;
  const when = (list: QuoteModel['charges'][number]['when']) =>
    list.length === 0 ? 'Always' : `When ${list.map(words).join(' and ')}`;
  const money = (value: number) => formatUnits(value, listing?.currency ?? 'units');
  return {
    charges: model.charges.map((rule) => ({
      id: rule.id,
      condition: when(rule.when),
      effect:
        rule.perUnitOf === null
          ? `add ${money(rule.amountMinor)}`
          : `add ${money(rule.amountMinor)} for each unit of ${name(rule.perUnitOf)}`,
    })),
    adjustments: model.adjustments.map((rule) => ({
      id: rule.id,
      condition: when(rule.when),
      effect: rule.bps < 0 ? `take ${formatBps(-rule.bps)} off the total` : `add ${formatBps(rule.bps)} to the total`,
    })),
  };
}

export const QUOTE_EVALUATION_ORDER: readonly string[] = [
  'Every matching charge is added together.',
  'The matching percentages are added to 100% and applied once to that sum.',
  'The result is rounded half-up to a whole unit.',
  'A negative price is rejected, not clamped.',
];

export const modelJson = (model: AnyModel): string => JSON.stringify(model, null, 2);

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
export const sameModel = (a: AnyModel, b: AnyModel): boolean =>
  JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
