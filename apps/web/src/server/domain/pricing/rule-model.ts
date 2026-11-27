// RuleModelV1 (docs/05). The Zod schema mirrors contracts/rule-model.schema.json; the rules a
// JSON schema cannot express are checked by `parseRuleModel`.
import { z } from 'zod';
import { deepFreeze, identifierSchema } from '../wire';
import { AMOUNT_MAX_CENTS, AMOUNT_MIN_CENTS, DOMAIN_AMOUNTS, MEMBERSHIPS, REGIONS } from './experiment-input';

const predicateSchema = z.discriminatedUnion('field', [
  z.strictObject({
    field: z.literal('amountCents'),
    op: z.enum(['eq', 'gte', 'lte', 'gt', 'lt']),
    value: z.number().int().min(AMOUNT_MIN_CENTS).max(AMOUNT_MAX_CENTS),
  }),
  z.strictObject({ field: z.literal('membership'), op: z.literal('eq'), value: z.enum(MEMBERSHIPS) }),
  z.strictObject({ field: z.literal('region'), op: z.literal('eq'), value: z.enum(REGIONS) }),
  z.strictObject({ field: z.literal('weekend'), op: z.literal('eq'), value: z.boolean() }),
]);

const whenSchema = z.array(predicateSchema).max(4);

const discountRuleSchema = z.strictObject({
  id: identifierSchema,
  when: whenSchema,
  discountBps: z.number().int().min(0).max(10_000),
});

const surchargeRuleSchema = z.strictObject({
  id: identifierSchema,
  when: whenSchema,
  surchargeCents: z.number().int().min(0).max(100_000),
});

export const ruleModelSchema = z.strictObject({
  schemaVersion: z.literal(1),
  discountRules: z.array(discountRuleSchema).max(8),
  surchargeRules: z.array(surchargeRuleSchema).max(4),
  discountCapBps: z.number().int().min(0).max(10_000).nullable(),
});

export type RuleModel = z.infer<typeof ruleModelSchema>;
export type Predicate = z.infer<typeof predicateSchema>;
export type AmountPredicate = Extract<Predicate, { field: 'amountCents' }>;

declare const validated: unique symbol;
/** A model that passed both the schema and the cross-field checks. Only `parseRuleModel` makes one. */
export type ValidRuleModel = Readonly<RuleModel> & { readonly [validated]: true };

export type RuleModelIssueCode =
  | 'SCHEMA'
  | 'DUPLICATE_RULE_ID'
  | 'DUPLICATE_RULE'
  | 'DUPLICATE_PREDICATE'
  | 'IMPOSSIBLE_CONDITION';

export interface RuleModelIssue {
  code: RuleModelIssueCode;
  /** Structural location only, such as `discountRules.1.when`. */
  path: string;
}

export type RuleModelResult = { ok: true; model: ValidRuleModel } | { ok: false; issues: RuleModelIssue[] };

export function matchesAmount(predicate: AmountPredicate, amountCents: number): boolean {
  switch (predicate.op) {
    case 'eq':
      return amountCents === predicate.value;
    case 'gte':
      return amountCents >= predicate.value;
    case 'lte':
      return amountCents <= predicate.value;
    case 'gt':
      return amountCents > predicate.value;
    case 'lt':
      return amountCents < predicate.value;
  }
}

export const predicateKey = (predicate: Predicate): string =>
  `${predicate.field}:${predicate.op}:${String(predicate.value)}`;

/** True when no input in the supported domain can satisfy every predicate. */
function isImpossible(when: readonly Predicate[]): boolean {
  const required = new Map<string, string>();
  const amounts: AmountPredicate[] = [];
  for (const predicate of when) {
    if (predicate.field === 'amountCents') {
      amounts.push(predicate);
      continue;
    }
    const value = String(predicate.value);
    if ((required.get(predicate.field) ?? value) !== value) return true;
    required.set(predicate.field, value);
  }
  return !DOMAIN_AMOUNTS.some((amount) => amounts.every((predicate) => matchesAmount(predicate, amount)));
}

function crossFieldIssues(model: RuleModel): RuleModelIssue[] {
  const issues: RuleModelIssue[] = [];
  const ids = new Set<string>();
  const lists = [
    { name: 'discountRules', rules: model.discountRules.map((r) => ({ ...r, effect: r.discountBps })) },
    { name: 'surchargeRules', rules: model.surchargeRules.map((r) => ({ ...r, effect: r.surchargeCents })) },
  ];
  for (const { name, rules } of lists) {
    const bodies = new Set<string>();
    rules.forEach((rule, index) => {
      const path = `${name}.${index}`;
      if (ids.has(rule.id)) issues.push({ code: 'DUPLICATE_RULE_ID', path: `${path}.id` });
      ids.add(rule.id);
      const keys = rule.when.map(predicateKey);
      if (new Set(keys).size !== keys.length) issues.push({ code: 'DUPLICATE_PREDICATE', path: `${path}.when` });
      if (isImpossible(rule.when)) issues.push({ code: 'IMPOSSIBLE_CONDITION', path: `${path}.when` });
      const body = JSON.stringify([[...keys].sort(), rule.effect]);
      if (bodies.has(body)) issues.push({ code: 'DUPLICATE_RULE', path });
      bodies.add(body);
    });
  }
  return issues;
}

/** Validates untrusted input. The result is a frozen copy, detached from the caller's object. */
export function parseRuleModel(candidate: unknown): RuleModelResult {
  const parsed = ruleModelSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((issue) => ({ code: 'SCHEMA', path: issue.path.map(String).join('.') })),
    };
  }
  const issues = crossFieldIssues(parsed.data);
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, model: deepFreeze(parsed.data) as ValidRuleModel };
}
