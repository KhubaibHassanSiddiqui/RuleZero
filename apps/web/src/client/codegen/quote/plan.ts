// Source generation for the general quote language (docs/18): what every emitter shares. The
// reference for behaviour is src/server/domain/quote/quote.ts. Only checked numbers, checked field
// names and checked choice values reach a file; rule IDs, the model's only free text, never do.
import {
  domainSchema,
  MAX_CHARGE_MINOR,
  MAX_PRICE_MINOR,
  parseQuoteModel,
  predicateKey,
  type QuoteDomain,
  type QuoteField,
  type QuotePredicate,
  type ValidQuoteModel,
} from '../../../shared/contract/quote-model';
import { digits, percent, UnsupportedConstruct } from '../shared';
import { GENERATOR_VERSION } from '../types';

export { MAX_CHARGE_MINOR, MAX_PRICE_MINOR };

/**
 * A field name becomes a parameter name in four languages. A name that is a keyword in one of them,
 * or that a generated body uses itself, is refused rather than renamed.
 */
const RESERVED: ReadonlySet<string> = new Set(
  (
    'abstract and any arguments as assert async await base bigint bool boolean break byte case catch char checked class ' +
    'const continue debugger decimal declare def default del delegate delete do double elif else enum eval event except ' +
    'explicit export extends extern false final finally fixed float for foreach from function global goto if ' +
    'implements implicit import in instanceof int interface internal is isinstance lambda let lock long namespace native ' +
    'new nonlocal not null number object of operator or out override package params pass private protected public ' +
    'raise readonly record ref return sbyte sealed short sizeof stackalloc static strictfp str string struct super switch ' +
    'synchronized this throw throws transient true try type typeof uint ulong unchecked undefined unsafe ushort using ' +
    'value var virtual void volatile while with yield ' +
    'total adjustmentBps factorBps price priceMinor min max'
  ).split(' '),
);

export interface QuotePlannedRule {
  readonly conditions: readonly QuotePredicate[];
  readonly comment: string;
}

export interface PlannedCharge extends QuotePlannedRule {
  readonly amountMinor: number;
  readonly perUnitOf: string | null;
}

export interface PlannedAdjustment extends QuotePlannedRule {
  readonly bps: number;
}

export interface QuotePlan {
  readonly modelHash: string;
  readonly fields: readonly QuoteField[];
  readonly charges: readonly PlannedCharge[];
  readonly adjustments: readonly PlannedAdjustment[];
}

const OPERATOR_WORDS = { eq: 'is', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' } as const;

function conditionWords(predicate: QuotePredicate): string {
  if (typeof predicate.value === 'boolean') return `${predicate.field} is ${predicate.value ? 'on' : 'off'}`;
  return `${predicate.field} ${OPERATOR_WORDS[predicate.op]} ${predicate.value}`;
}

const when = (conditions: readonly QuotePredicate[]): string =>
  conditions.length === 0 ? 'always' : `when ${conditions.map(conditionWords).join(' and ')}`;

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const ordered = (conditions: readonly QuotePredicate[]): QuotePredicate[] =>
  [...conditions].sort((a, b) => byText(predicateKey(a), predicateKey(b))).map((entry) => ({ ...entry }));

const orderKey = (conditions: readonly QuotePredicate[], ...effect: (number | string | null)[]): string =>
  JSON.stringify([conditions.map(predicateKey).sort(), ...effect]);

function chargeComment(amountMinor: number, perUnitOf: string | null, conditions: readonly QuotePredicate[]): string {
  const sign = amountMinor < 0 ? 'Subtract' : 'Add';
  const unit = perUnitOf === null ? '' : ` for each unit of ${perUnitOf}`;
  return `${sign} ${Math.abs(amountMinor)} minor units${unit} ${when(conditions)}.`;
}

const adjustmentComment = (bps: number, conditions: readonly QuotePredicate[]): string =>
  `${bps < 0 ? 'Take off' : 'Add'} ${percent(Math.abs(bps))} ${when(conditions)}.`;

/** Checks the domain and the model again, then orders rules as the canonical form does. */
export function planQuoteModel(model: ValidQuoteModel, domain: QuoteDomain, modelHash: string): QuotePlan {
  const checked = domainSchema.safeParse(domain);
  const parsed = checked.success ? parseQuoteModel(model, checked.data) : null;
  if (!checked.success || !parsed?.ok || !/^[a-f0-9]{64}$/.test(modelHash)) throw new UnsupportedConstruct();
  if (checked.data.fields.some((field) => RESERVED.has(field.key))) throw new UnsupportedConstruct();
  // Validation refuses identical rules, so the order below is the same for one canonical model.
  return {
    modelHash,
    fields: checked.data.fields,
    charges: [...parsed.model.charges]
      .sort((a, b) =>
        byText(orderKey(a.when, a.amountMinor, a.perUnitOf), orderKey(b.when, b.amountMinor, b.perUnitOf)),
      )
      .map(({ when: conditions, amountMinor, perUnitOf }) => {
        const sorted = ordered(conditions);
        return { conditions: sorted, amountMinor, perUnitOf, comment: chargeComment(amountMinor, perUnitOf, sorted) };
      }),
    adjustments: [...parsed.model.adjustments]
      .sort((a, b) => byText(orderKey(a.when, a.bps), orderKey(b.when, b.bps)))
      .map(({ when: conditions, bps }) => {
        const sorted = ordered(conditions);
        return { conditions: sorted, bps, comment: adjustmentComment(bps, sorted) };
      }),
  };
}

/** One line for each input, for a file header and a README. */
export function inputLines(fields: readonly QuoteField[]): string[] {
  return fields.map((field) => {
    if (field.kind === 'flag') return `${field.key}: true or false`;
    if (field.kind === 'choice') return `${field.key}: ${field.values.join(', ')}`;
    const step = field.step === 1 ? '' : ` in steps of ${field.step}`;
    return `${field.key}: whole number, ${digits(field.min)} to ${digits(field.max)}${step}`;
  });
}

/** The lowest value of every input: a call that is always legal. */
export const exampleValues = (fields: readonly QuoteField[]): (number | string | boolean)[] =>
  fields.map((field) => (field.kind === 'integer' ? field.min : field.kind === 'choice' ? (field.values[0] ?? '') : true));

/** The header of every file, without comment markers. It holds nothing that varies between runs. */
export function quoteHeaderLines(plan: QuotePlan, usage: string): string[] {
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
    ...inputLines(plan.fields).map((line) => `  ${line}`),
    "Result: the price in whole minor units of the application's currency. Any other input is",
    'rejected.',
    '',
    'Order of calculation: matching charges are added; the matching percentages are added to',
    '100% and the sum is multiplied once, rounded half-up to the minor unit. A negative sum or',
    'a negative factor is rejected, never rounded up to zero. Only integer arithmetic is used.',
    '',
    'Example',
    `  ${usage}`,
  ];
}
