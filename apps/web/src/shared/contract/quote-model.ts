// The general quote rule language (docs/18): a price computed from whatever inputs one registered
// form has. A domain says which inputs exist and their legal values; it says nothing about prices.
// A model is a sum of charges, each fixed or per unit of a whole-number input, and then one
// multiplication by the sum of the percentage adjustments. Nothing in a model is executed.
import { z } from 'zod';
import { deepFreeze, identifierSchema } from './wire';

export const MAX_FIELDS = 5;
export const MAX_CHOICES = 10;
/** The most inputs a domain may have: all of them can be listed. */
export const MAX_DOMAIN_SIZE = 50_000;
export const MAX_CHARGES = 12;
export const MAX_ADJUSTMENTS = 4;
export const MAX_PREDICATES = 4;
/** Whole minor units of the target's currency. */
export const MAX_CHARGE_MINOR = 100_000_000;
export const MAX_PRICE_MINOR = 1_000_000_000;

const keySchema = z.string().regex(/^[a-z][A-Za-z0-9]{0,23}$/);
const choiceSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 _-]{0,31}$/);

const fieldSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    key: keySchema,
    kind: z.literal('integer'),
    min: z.number().int().min(0).max(1_000_000),
    max: z.number().int().min(0).max(1_000_000),
    /** Values are `min`, `min + step`, and so on up to `max`. */
    step: z.number().int().min(1).max(100_000),
  }),
  z.strictObject({ key: keySchema, kind: z.literal('choice'), values: z.array(choiceSchema).min(2).max(MAX_CHOICES) }),
  z.strictObject({ key: keySchema, kind: z.literal('flag') }),
]);

export type QuoteField = z.infer<typeof fieldSchema>;
export type IntegerField = Extract<QuoteField, { kind: 'integer' }>;

export const fieldSize = (field: QuoteField): number =>
  field.kind === 'integer'
    ? Math.floor((field.max - field.min) / field.step) + 1
    : field.kind === 'choice'
      ? field.values.length
      : 2;

export const domainSchema = z
  .strictObject({ fields: z.array(fieldSchema).min(1).max(MAX_FIELDS) })
  .refine((domain) => new Set(domain.fields.map((field) => field.key)).size === domain.fields.length, {
    error: 'duplicate field key',
  })
  .refine(
    (domain) =>
      domain.fields.every(
        (field) =>
          (field.kind !== 'integer' || (field.max > field.min && (field.max - field.min) % field.step === 0)) &&
          (field.kind !== 'choice' || new Set(field.values).size === field.values.length),
      ),
    { error: 'invalid field' },
  )
  .refine((domain) => domain.fields.reduce((size, field) => size * fieldSize(field), 1) <= MAX_DOMAIN_SIZE, {
    error: 'domain too large',
  });

export type QuoteDomain = z.infer<typeof domainSchema>;
export type QuoteValue = number | string | boolean;
export type QuoteInput = Readonly<Record<string, QuoteValue>>;

/** A checked, frozen copy of a domain. Throws for a domain this language cannot describe. */
export const defineDomain = (candidate: unknown): QuoteDomain => deepFreeze(domainSchema.parse(candidate));

const valueSchema = (field: QuoteField): z.ZodType<QuoteValue> => {
  if (field.kind === 'flag') return z.boolean();
  if (field.kind === 'choice') return z.enum(field.values as [string, ...string[]]);
  return z
    .number()
    .int()
    .min(field.min)
    .max(field.max)
    .refine((value) => (value - field.min) % field.step === 0);
};

/** Exactly the domain's keys, each with a legal value. */
export const inputSchemaFor = (domain: QuoteDomain): z.ZodType<QuoteInput> =>
  z.strictObject(Object.fromEntries(domain.fields.map((field) => [field.key, valueSchema(field)])));

const predicateSchema = z.strictObject({
  field: keySchema,
  op: z.enum(['eq', 'gt', 'gte', 'lt', 'lte']),
  value: z.union([z.number().int().min(0).max(1_000_000), choiceSchema, z.boolean()]),
});

export type QuotePredicate = z.infer<typeof predicateSchema>;

const whenSchema = z.array(predicateSchema).max(MAX_PREDICATES);

const chargeSchema = z.strictObject({
  id: identifierSchema,
  when: whenSchema,
  /** Minor units: added once, or once for each unit of `perUnitOf`. May be negative. */
  amountMinor: z.number().int().min(-MAX_CHARGE_MINOR).max(MAX_CHARGE_MINOR),
  /** A whole-number input to multiply by, or null for a fixed charge. */
  perUnitOf: keySchema.nullable(),
});

const adjustmentSchema = z.strictObject({
  id: identifierSchema,
  when: whenSchema,
  /** Basis points added to 100%: negative is a discount. */
  bps: z.number().int().min(-10_000).max(100_000),
});

export const quoteModelSchema = z.strictObject({
  schemaVersion: z.literal(2),
  charges: z.array(chargeSchema).min(1).max(MAX_CHARGES),
  adjustments: z.array(adjustmentSchema).max(MAX_ADJUSTMENTS),
});

export type QuoteModel = z.infer<typeof quoteModelSchema>;

declare const validated: unique symbol;
/** A model checked against one domain. Only `parseQuoteModel` makes one. */
export type ValidQuoteModel = Readonly<QuoteModel> & { readonly [validated]: true };

export type QuoteIssueCode =
  | 'SCHEMA'
  | 'UNKNOWN_FIELD'
  | 'WRONG_OPERATOR'
  | 'WRONG_VALUE'
  | 'NOT_A_NUMBER_FIELD'
  | 'IMPOSSIBLE_CONDITION'
  | 'DUPLICATE_RULE_ID'
  | 'DUPLICATE_RULE';

export interface QuoteIssue {
  code: QuoteIssueCode;
  /** Structural location only, such as `charges.1.when`. */
  path: string;
}

export type QuoteModelResult = { ok: true; model: ValidQuoteModel } | { ok: false; issues: QuoteIssue[] };

export function matchesPredicate(predicate: QuotePredicate, input: QuoteInput): boolean {
  const actual = input[predicate.field];
  if (predicate.op === 'eq') return actual === predicate.value;
  if (typeof actual !== 'number' || typeof predicate.value !== 'number') return false;
  switch (predicate.op) {
    case 'gt':
      return actual > predicate.value;
    case 'gte':
      return actual >= predicate.value;
    case 'lt':
      return actual < predicate.value;
    case 'lte':
      return actual <= predicate.value;
  }
}

/** The legal values of one field, in a stable order. */
export function fieldValues(field: QuoteField): QuoteValue[] {
  if (field.kind === 'flag') return [false, true];
  if (field.kind === 'choice') return [...field.values];
  return Array.from({ length: fieldSize(field) }, (_, index) => field.min + index * field.step);
}

export const predicateKey = (predicate: QuotePredicate): string =>
  JSON.stringify([predicate.field, predicate.op, predicate.value]);

function predicateIssue(predicate: QuotePredicate, domain: QuoteDomain): QuoteIssueCode | null {
  const field = domain.fields.find((entry) => entry.key === predicate.field);
  if (!field) return 'UNKNOWN_FIELD';
  if (field.kind !== 'integer' && predicate.op !== 'eq') return 'WRONG_OPERATOR';
  const { value } = predicate;
  const fits =
    field.kind === 'flag'
      ? typeof value === 'boolean'
      : field.kind === 'choice'
        ? typeof value === 'string' && field.values.includes(value)
        : typeof value === 'number' && value >= field.min && value <= field.max;
  return fits ? null : 'WRONG_VALUE';
}

/** True when no value of some field satisfies every predicate on it. */
function isImpossible(when: readonly QuotePredicate[], domain: QuoteDomain): boolean {
  return domain.fields.some((field) => {
    const own = when.filter((predicate) => predicate.field === field.key);
    return own.length > 0 && !fieldValues(field).some((value) => own.every((p) => matchesPredicate(p, { [field.key]: value })));
  });
}

function crossIssues(model: QuoteModel, domain: QuoteDomain): QuoteIssue[] {
  const issues: QuoteIssue[] = [];
  const ids = new Set<string>();
  const lists = [
    { name: 'charges', rules: model.charges.map((r) => ({ ...r, effect: [r.amountMinor, r.perUnitOf] })) },
    { name: 'adjustments', rules: model.adjustments.map((r) => ({ ...r, effect: [r.bps] })) },
  ];
  for (const { name, rules } of lists) {
    const bodies = new Set<string>();
    rules.forEach((rule, index) => {
      const path = `${name}.${index}`;
      if (ids.has(rule.id)) issues.push({ code: 'DUPLICATE_RULE_ID', path: `${path}.id` });
      ids.add(rule.id);
      let sound = true;
      for (const predicate of rule.when) {
        const code = predicateIssue(predicate, domain);
        if (code) {
          sound = false;
          issues.push({ code, path: `${path}.when` });
        }
      }
      if (sound && isImpossible(rule.when, domain)) issues.push({ code: 'IMPOSSIBLE_CONDITION', path: `${path}.when` });
      const body = JSON.stringify([rule.when.map(predicateKey).sort(), rule.effect]);
      if (bodies.has(body)) issues.push({ code: 'DUPLICATE_RULE', path });
      bodies.add(body);
    });
  }
  model.charges.forEach((charge, index) => {
    if (charge.perUnitOf === null) return;
    const field = domain.fields.find((entry) => entry.key === charge.perUnitOf);
    if (field?.kind !== 'integer') {
      issues.push({ code: field ? 'NOT_A_NUMBER_FIELD' : 'UNKNOWN_FIELD', path: `charges.${index}.perUnitOf` });
    }
  });
  return issues;
}

/** Validates untrusted input against one domain. The result is a frozen, detached copy. */
export function parseQuoteModel(candidate: unknown, domain: QuoteDomain): QuoteModelResult {
  const parsed = quoteModelSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((issue) => ({ code: 'SCHEMA', path: issue.path.map(String).join('.') })),
    };
  }
  const issues = crossIssues(parsed.data, domain);
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, model: deepFreeze(parsed.data) as ValidQuoteModel };
}

/**
 * The one definition of a model's identity. Charges are added and predicates are ANDed, so neither
 * their order nor the rule IDs change what a model computes. Different forms do not prove
 * different behaviour.
 */
export function canonicalizeQuoteModel(model: ValidQuoteModel): string {
  const rule = (when: readonly QuotePredicate[], ...effect: (number | string | null)[]) =>
    JSON.stringify([when.map(predicateKey).sort(), ...effect]);
  return JSON.stringify({
    schemaVersion: model.schemaVersion,
    charges: model.charges.map((entry) => rule(entry.when, entry.amountMinor, entry.perUnitOf)).sort(),
    adjustments: model.adjustments.map((entry) => rule(entry.when, entry.bps)).sort(),
  });
}
