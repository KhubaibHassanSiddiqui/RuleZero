// What every emitter shares: the checked plan of a model, the input domain and the fixed wording.
// The reference for behaviour is src/server/domain/pricing/evaluate.ts (docs/05).
import { canonicalRule } from '../../shared/contract/canonical';
import { AMOUNT_MAX_CENTS, AMOUNT_MIN_CENTS, AMOUNT_STEP_CENTS } from '../../shared/contract/experiment-input';
import type { Predicate, ValidRuleModel } from '../../shared/contract/rule-model';
import { GENERATOR_VERSION, type Condition, type Plan, type PlannedRule } from './types';

/** evaluate.ts MAX_PRICE_CENTS. A test holds the two equal. */
export const MAX_PRICE_CENTS = 1_000_000;
export const BPS_SCALE = 10_000;

export const DOMAIN = { min: AMOUNT_MIN_CENTS, max: AMOUNT_MAX_CENTS, step: AMOUNT_STEP_CENTS } as const;

/** Thrown for anything the emitters do not know how to translate. Never guess. */
export class UnsupportedConstruct extends Error {
  override readonly name = 'UnsupportedConstruct';
  constructor(options?: ErrorOptions) {
    super('the model holds a construct this generator cannot translate', options);
  }
}

/** A new rule-language variant fails to compile here until every emitter handles it. */
export function unsupported(value: never): never {
  throw new UnsupportedConstruct({ cause: value });
}

export function wholeNumber(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new UnsupportedConstruct();
  }
  return value;
}

function oneOf<const T extends string | number | boolean>(value: unknown, allowed: readonly T[]): T {
  const found = allowed.find((entry) => entry === value);
  if (found === undefined) throw new UnsupportedConstruct();
  return found;
}

/** Copies only checked values, so no string from the model can reach the source. */
function condition(predicate: Predicate): Condition {
  switch (predicate.field) {
    case 'amountCents':
      return {
        field: 'amountCents',
        op: oneOf(predicate.op, ['eq', 'gte', 'lte', 'gt', 'lt']),
        value: wholeNumber(predicate.value, AMOUNT_MIN_CENTS, AMOUNT_MAX_CENTS),
      };
    case 'membership':
      oneOf(predicate.op, ['eq']);
      return { field: 'membership', value: oneOf(predicate.value, ['standard', 'gold']) };
    case 'region':
      oneOf(predicate.op, ['eq']);
      return { field: 'region', value: oneOf(predicate.value, ['domestic', 'international']) };
    case 'weekend':
      oneOf(predicate.op, ['eq']);
      return { field: 'weekend', value: oneOf(predicate.value, [true, false]) };
    default:
      return unsupported(predicate);
  }
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const predicateOrder = (predicate: Predicate): string => canonicalRule([predicate], 0);

/**
 * Rules and conditions in the order of the canonical form, so that two models with one hash give one
 * file. Rule IDs are dropped: they do not change a price and are the model's only free text.
 */
function planRules<R extends { readonly when: readonly Predicate[] }>(
  rules: readonly R[],
  effect: (rule: R) => number,
  maxEffect: number,
): PlannedRule[] {
  return [...rules]
    .sort((a, b) => byText(canonicalRule(a.when, effect(a)), canonicalRule(b.when, effect(b))))
    .map((rule) => ({
      conditions: [...rule.when].sort((a, b) => byText(predicateOrder(a), predicateOrder(b))).map(condition),
      effect: wholeNumber(effect(rule), 0, maxEffect),
    }));
}

export function planModel(model: ValidRuleModel, modelHash: string): Plan {
  oneOf(model.schemaVersion, [1]);
  if (!/^[a-f0-9]{64}$/.test(modelHash)) throw new UnsupportedConstruct();
  return {
    modelHash,
    discounts: planRules(model.discountRules, (rule) => rule.discountBps, BPS_SCALE),
    surcharges: planRules(model.surchargeRules, (rule) => rule.surchargeCents, 100_000),
    capBps: model.discountCapBps === null ? null : wholeNumber(model.discountCapBps, 0, BPS_SCALE),
  };
}

/** 12345 as `12_345`, which all four languages read. */
export const digits = (value: number): string => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '_');

/** Basis points as a percentage, with integer arithmetic. */
export function percent(bps: number): string {
  const hundredths = bps % 100;
  const whole = (bps - hundredths) / 100;
  return hundredths === 0 ? `${whole}%` : `${whole}.${String(hundredths).padStart(2, '0').replace(/0$/, '')}%`;
}

export function dollars(cents: number): string {
  const rest = cents % 100;
  return `$${(cents - rest) / 100}.${String(rest).padStart(2, '0')}`;
}

const AMOUNT_WORDS = {
  eq: 'is exactly',
  gte: 'is at least',
  lte: 'is at most',
  gt: 'is more than',
  lt: 'is less than',
} as const;

function conditionWords(entry: Condition): string {
  switch (entry.field) {
    case 'amountCents':
      return `the amount ${AMOUNT_WORDS[entry.op]} ${dollars(entry.value)}`;
    case 'membership':
      return `membership is ${entry.value}`;
    case 'region':
      return `region is ${entry.value}`;
    case 'weekend':
      return entry.value ? 'the order is on a weekend' : 'the order is not on a weekend';
    default:
      return unsupported(entry);
  }
}

const when = (rule: PlannedRule): string =>
  rule.conditions.length === 0 ? 'always' : `when ${rule.conditions.map(conditionWords).join(' and ')}`;

export const discountComment = (rule: PlannedRule): string => `${percent(rule.effect)} off ${when(rule)}.`;
export const surchargeComment = (rule: PlannedRule): string => `Add ${dollars(rule.effect)} ${when(rule)}.`;

/** The highest total discount: the model's cap, never above 100%. */
export const effectiveCapBps = (plan: Plan): number => Math.min(BPS_SCALE, plan.capBps ?? BPS_SCALE);

export const capComment = (plan: Plan): string =>
  plan.capBps === null
    ? 'The model states no discount cap; the total never exceeds 100%.'
    : `The model caps the total discount at ${percent(plan.capBps)}.`;

/** The header of every file, without comment markers. It holds nothing that varies between runs. */
export function headerLines(plan: Plan, usage: string): string[] {
  return [
    `Generated by RuleZero, source generator ${GENERATOR_VERSION}. Edit a copy, not this file.`,
    '',
    'Reconstructed from the observed behaviour of a running pricing form. This is not the',
    'original application\'s source code, and it is not proven equivalent to it. Read the',
    'run\'s independent verification before relying on it.',
    '',
    'Model SHA-256 (canonical form):',
    `  ${plan.modelHash}`,
    '',
    'Inputs',
    `  amount in cents   whole dollars: ${digits(DOMAIN.min)} to ${digits(DOMAIN.max)} in steps of ${DOMAIN.step}`,
    '  membership        standard or gold',
    '  region            domestic or international',
    '  weekend           true or false',
    'Result: the price in whole cents. Any other input is rejected.',
    '',
    'Order of calculation: matching discounts are added and capped; the discount is applied',
    'once and rounded half-up to the cent; matching surcharges are then added.',
    'Only integer arithmetic is used.',
    '',
    'Example',
    `  ${usage}`,
  ];
}

/** `//`-comments for C#, TypeScript and Java. */
export const slashComment = (lines: readonly string[]): string[] =>
  lines.map((line) => (line === '' ? '//' : `// ${line}`));

export const indent = (lines: readonly string[], spaces: number): string[] =>
  lines.map((line) => (line === '' ? '' : `${' '.repeat(spaces)}${line}`));

/** One rule in a brace language: its comment, then a guarded or unconditional addition. */
export function braceRule(
  rule: PlannedRule,
  comment: string,
  statement: string,
  render: (entry: Condition) => string,
): string[] {
  const head = `// ${comment}`;
  return rule.conditions.length === 0
    ? [head, statement]
    : [head, `if (${rule.conditions.map(render).join(' && ')})`, '{', `    ${statement}`, '}'];
}

export const OPERATORS = { eq: '==', gte: '>=', lte: '<=', gt: '>', lt: '<' } as const;

/** Joins blocks with one blank line between them, leaving out empty blocks. */
export const blocks = (...groups: readonly (readonly string[])[]): string[] =>
  groups.filter((group) => group.length > 0).flatMap((group, index) => (index === 0 ? group : ['', ...group]));
