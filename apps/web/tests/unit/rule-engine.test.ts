// RuleModelV1 semantics (docs/05, T01 and T02). Fixtures are test data only.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { canonicalizeRuleModel, hashRuleModel, modelComplexity } from '../../src/server/domain/pricing/canonical';
import {
  discountedCents,
  evaluateRuleModel,
  MAX_PRICE_CENTS,
  predictCents,
  PriceOutOfRangeError,
  withinOutputLimit,
} from '../../src/server/domain/pricing/evaluate';
import {
  enumerateInputDomain,
  experimentInputSchema,
  inputFingerprint,
  type ExperimentInput,
} from '../../src/server/domain/pricing/experiment-input';
import { parseRuleModel, type RuleModel, type ValidRuleModel } from '../../src/server/domain/pricing/rule-model';
import { exampleModel, input, model, rule, surcharge, when } from '../fakes/rule-models';

const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const cases = z
  .array(z.strictObject({ input: experimentInputSchema, expectedCents: z.number().int() }))
  .parse(read('fixtures/rule-engine-cases.json'));

const issues = (candidate: unknown) => {
  const result = parseRuleModel(candidate);
  return result.ok ? [] : result.issues.map((issue) => issue.code);
};

describe('rule-engine fixtures', () => {
  it('has rows to check', () => {
    expect(cases.length).toBeGreaterThanOrEqual(8);
  });

  it.each(cases)('prices $input as $expectedCents', ({ input: row, expectedCents }) => {
    expect(predictCents(exampleModel(), row)).toBe(expectedCents);
  });
});

describe('thresholds and conditions', () => {
  const bulkAt = (op: 'eq' | 'gte' | 'lte' | 'gt' | 'lt', value: number) =>
    model({ discountRules: [rule('r', [when.amount(op, value)], 1_000)] });

  // Below, at and above a threshold of 20,000 cents: true means the 10% applied.
  it.each([
    ['eq', [false, true, false]],
    ['gte', [false, true, true]],
    ['lte', [true, true, false]],
    ['gt', [false, false, true]],
    ['lt', [true, false, false]],
  ] as const)('applies %s inclusively or exclusively', (op, expected) => {
    const priced = [19_900, 20_000, 20_100].map(
      (amountCents) => predictCents(bulkAt(op, 20_000), input({ amountCents })) < amountCents,
    );
    expect(priced).toEqual(expected);
  });

  it('accepts a threshold between two grid amounts', () => {
    const between = bulkAt('gt', 19_999);
    expect(predictCents(between, input({ amountCents: 19_900 }))).toBe(19_900);
    expect(predictCents(between, input({ amountCents: 20_000 }))).toBe(18_000);
  });

  it('requires every predicate of a rule (AND)', () => {
    const both = model({ discountRules: [rule('r', [when.gold, when.weekend(true)], 1_000)] });
    expect(predictCents(both, input({ membership: 'gold', weekend: true }))).toBe(9_000);
    expect(predictCents(both, input({ membership: 'gold' }))).toBe(10_000);
    expect(predictCents(both, input({ weekend: true }))).toBe(10_000);
  });

  it('applies an empty condition list to every input', () => {
    expect(predictCents(model({ discountRules: [rule('all', [], 100)] }), input())).toBe(9_900);
  });

  it('expresses a regional exclusion with predicates and still adds the surcharge', () => {
    const exclusion = model({
      discountRules: [rule('gold', [when.gold, when.region('domestic')], 2_000)],
      surchargeRules: [surcharge('intl', [when.region('international')], 1_200)],
    });
    expect(predictCents(exclusion, input({ membership: 'gold' }))).toBe(8_000);
    expect(predictCents(exclusion, input({ membership: 'gold', region: 'international' }))).toBe(11_200);
    expect(predictCents(exclusion, input({ region: 'international' }))).toBe(11_200);
  });

  it('adds every matching surcharge after the discount, never discounting it', () => {
    const stacked = model({
      discountRules: [rule('half', [], 5_000)],
      surchargeRules: [surcharge('a', [], 100), surcharge('b', [when.weekend(true)], 25)],
    });
    expect(evaluateRuleModel(stacked, input({ weekend: true }))).toEqual({
      finalCents: 5_125,
      appliedDiscountBps: 5_000,
      surchargeCents: 125,
      matchedRuleIds: ['half', 'a', 'b'],
    });
  });
});

describe('stacking and caps', () => {
  const overlapping = (discountCapBps: number | null) =>
    model({
      discountRules: [rule('a', [], 1_000), rule('b', [when.gold], 800), rule('c', [when.weekend(true)], 500)],
      discountCapBps,
    });
  const all = input({ membership: 'gold', weekend: true });

  it.each([
    [null, 2_300],
    [2_400, 2_300],
    [2_300, 2_300],
    [2_299, 2_299],
    [500, 500],
    [0, 0],
  ])('sums overlapping discounts and caps them at %s', (cap, applied) => {
    expect(evaluateRuleModel(overlapping(cap), all).appliedDiscountBps).toBe(applied);
  });

  it('never discounts more than 100%, with or without a cap', () => {
    for (const cap of [null, 10_000]) {
      const huge = model({ discountRules: [rule('a', [], 10_000), rule('b', [when.gold], 10_000)], discountCapBps: cap });
      expect(evaluateRuleModel(huge, input({ membership: 'gold' }))).toMatchObject({
        appliedDiscountBps: 10_000,
        finalCents: 0,
      });
    }
  });
});

describe('rounding and limits', () => {
  // Hand-worked on 100 cents: 10000 − bps, divided by 100.
  it.each([
    [0, 100],
    [49, 100], // 99.51
    [50, 100], // 99.50 rounds up
    [51, 99], // 99.49
    [150, 99], // 98.50 rounds up
    [9_950, 1], // 0.50 rounds up
    [9_951, 0], // 0.49
    [10_000, 0],
  ])('rounds half up once for %i bps', (bps, expected) => {
    expect(discountedCents(100, bps)).toBe(expected);
  });

  it('rounds the summed discount once rather than per rule', () => {
    // 100 × (1 − 0.0151) = 98.49 → 98. Rounding after each rule would give 99, then 98.25 → 98,
    // so this checks the summed rate; the half-up rows above check the rounding itself.
    const split = model({ discountRules: [rule('a', [], 75), rule('b', [], 76)] });
    expect(predictCents(split, input({ amountCents: 100 }))).toBe(98); // 98.49
  });

  it('accepts the output limit and rejects anything outside it', () => {
    expect(withinOutputLimit(0)).toBe(0);
    expect(withinOutputLimit(MAX_PRICE_CENTS)).toBe(1_000_000);
    for (const bad of [-1, MAX_PRICE_CENTS + 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => withinOutputLimit(bad)).toThrow(PriceOutOfRangeError);
    }
  });

  it('cannot exceed the output limit with any valid model: the largest price is 450,000 cents', () => {
    const largest = model({
      surchargeRules: [1, 2, 3, 4].map((n) => surcharge(`s${n}`, [when.amount('gte', 100 * n)], 100_000)),
    });
    expect(predictCents(largest, input({ amountCents: 50_000 }))).toBe(450_000);
  });

  it('stays a nonnegative integer within bounds over the whole domain, and is deterministic', () => {
    const domain = enumerateInputDomain();
    expect(domain).toHaveLength(4_000);
    expect(new Set(domain.map(inputFingerprint)).size).toBe(4_000);
    const first = domain.map((row) => predictCents(exampleModel(), row));
    expect(domain.map((row) => predictCents(exampleModel(), row))).toEqual(first);
    first.forEach((cents, index) => {
      const row = domain[index] as ExperimentInput;
      expect(Number.isInteger(cents) && cents >= 0 && cents <= row.amountCents + 500).toBe(true);
    });
  });

  it('does not change the model or the input it evaluates', () => {
    const frozen = exampleModel();
    const before = JSON.stringify(frozen);
    const row = Object.freeze(input({ membership: 'gold' }));
    predictCents(frozen, row);
    expect(JSON.stringify(frozen)).toBe(before);
    expect(Object.isFrozen(frozen.discountRules[0]?.when)).toBe(true);
  });

  it.each([
    { amountCents: 150 },
    { amountCents: 0 },
    { amountCents: 50_100 },
    { amountCents: 100.5 },
    { membership: 'platinum' },
    { region: 'lunar' },
    { weekend: 'yes' },
    { coupon: 'x' },
  ])('refuses to evaluate the invalid input %j', (patch) => {
    expect(() => evaluateRuleModel(exampleModel(), { ...input(), ...patch } as unknown as ExperimentInput)).toThrow();
  });
});

describe('model validation', () => {
  const base: RuleModel = { schemaVersion: 1, discountRules: [], surchargeRules: [], discountCapBps: null };
  const withRule = (patch: object) => ({ ...base, discountRules: [{ id: 'r', when: [], discountBps: 1, ...patch }] });

  it('accepts the example and an empty model', () => {
    expect(parseRuleModel(read('fixtures/example-rule-model.json')).ok).toBe(true);
    expect(parseRuleModel(base).ok).toBe(true);
  });

  it.each([
    ['a missing cap', { schemaVersion: 1, discountRules: [], surchargeRules: [] }],
    ['another version', { ...base, schemaVersion: 2 }],
    ['an extra property', { ...base, expression: 'amount * 2' }],
    ['a cap above 100%', { ...base, discountCapBps: 10_001 }],
    ['a fractional cap', { ...base, discountCapBps: 1.5 }],
    ['a negative discount', withRule({ discountBps: -1 })],
    ['a discount above 100%', withRule({ discountBps: 10_001 })],
    ['an unsupported field', withRule({ when: [{ field: 'coupon', op: 'eq', value: 'x' }] })],
    ['an unsupported operator', withRule({ when: [{ field: 'amountCents', op: 'neq', value: 100 }] })],
    ['a range operator on an enum', withRule({ when: [{ field: 'membership', op: 'gte', value: 'gold' }] })],
    ['a mistyped value', withRule({ when: [{ field: 'weekend', op: 'eq', value: 'true' }] })],
    ['an amount below the domain', withRule({ when: [{ field: 'amountCents', op: 'gte', value: 99 }] })],
    ['an amount above the domain', withRule({ when: [{ field: 'amountCents', op: 'lte', value: 50_001 }] })],
    ['five predicates', withRule({ when: [100, 200, 300, 400, 500].map((v) => when.amount('gte', v)) })],
    ['nine discount rules', { ...base, discountRules: [...Array(9).keys()].map((n) => rule(`r${n}`, [], n)) }],
    ['five surcharge rules', { ...base, surchargeRules: [...Array(5).keys()].map((n) => surcharge(`s${n}`, [], n)) }],
    ['a huge surcharge', { ...base, surchargeRules: [surcharge('s', [], 100_001)] }],
    ['a bad rule ID', withRule({ id: '1bad' })],
    ['code instead of a model', 'return amountCents'],
    ['nothing', null],
  ])('rejects %s', (_label, candidate) => {
    expect(issues(candidate)).toContain('SCHEMA');
  });

  it('rejects a rule ID reused across discount and surcharge lists', () => {
    expect(issues({ ...base, discountRules: [rule('x', [], 1)], surchargeRules: [surcharge('x', [], 1)] })).toEqual([
      'DUPLICATE_RULE_ID',
    ]);
  });

  it('rejects a repeated predicate and a repeated rule, in any order', () => {
    expect(issues(withRule({ when: [when.gold, when.gold] }))).toContain('DUPLICATE_PREDICATE');
    const twice = [rule('a', [when.gold, when.weekend(true)], 5), rule('b', [when.weekend(true), when.gold], 5)];
    expect(issues({ ...base, discountRules: twice })).toEqual(['DUPLICATE_RULE']);
    // Same conditions with another effect is not a duplicate.
    expect(issues({ ...base, discountRules: [rule('a', [when.gold], 5), rule('b', [when.gold], 6)] })).toEqual([]);
  });

  it.each([
    ['two memberships', [when.gold, { field: 'membership', op: 'eq', value: 'standard' }]],
    ['two weekend values', [when.weekend(true), when.weekend(false)]],
    ['an empty range', [when.amount('gt', 20_000), when.amount('lt', 20_000)]],
    ['a range with no grid amount', [when.amount('gt', 20_000), when.amount('lt', 20_100)]],
    ['two exact amounts', [when.amount('eq', 100), when.amount('eq', 200)]],
    ['an amount no order can have', [when.amount('eq', 150)]],
    ['above the largest amount', [when.amount('gt', 50_000)]],
  ])('rejects the impossible condition: %s', (_label, predicates) => {
    expect(issues(withRule({ when: predicates }))).toContain('IMPOSSIBLE_CONDITION');
  });

  it('accepts a range holding exactly one amount', () => {
    expect(issues(withRule({ when: [when.amount('gte', 20_000), when.amount('lt', 20_100)] }))).toEqual([]);
  });

  it('reports locations without echoing submitted values', () => {
    const result = parseRuleModel(withRule({ when: [{ field: 'membership', op: 'eq', value: 'SECRET-VALUE' }] }));
    expect(JSON.stringify(result)).not.toContain('SECRET-VALUE');
  });

  it('returns a copy that later edits to the source cannot change', () => {
    const source = structuredClone(base);
    const result = parseRuleModel(source);
    source.discountCapBps = 5;
    expect(result.ok && result.model.discountCapBps).toBe(null);
  });
});

describe('canonical form and hash', () => {
  const reordered = (): ValidRuleModel => {
    const source = structuredClone(exampleModel()) as unknown as RuleModel;
    return model({
      discountRules: source.discountRules
        .map((entry, index) => ({ ...entry, id: `renamed${index}`, when: [...entry.when].reverse() }))
        .reverse(),
      surchargeRules: source.surchargeRules,
      discountCapBps: source.discountCapBps,
    });
  };

  it('ignores rule order, predicate order and rule IDs', () => {
    expect(canonicalizeRuleModel(reordered())).toBe(canonicalizeRuleModel(exampleModel()));
    expect(hashRuleModel(reordered())).toBe(hashRuleModel(exampleModel()));
    expect(hashRuleModel(exampleModel())).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes when any effect, condition or cap changes', () => {
    const variants = [
      model({ discountRules: [rule('a', [when.gold], 1_000)] }),
      model({ discountRules: [rule('a', [when.gold], 1_001)] }),
      model({ discountRules: [rule('a', [when.weekend(true)], 1_000)] }),
      model({ discountRules: [rule('a', [when.gold], 1_000)], discountCapBps: 10_000 }),
      model({ surchargeRules: [surcharge('a', [when.gold], 1_000)] }),
      model({}),
    ];
    expect(new Set(variants.map(hashRuleModel)).size).toBe(variants.length);
  });

  it('counts rules, predicates and an explicit cap', () => {
    // 4 rules, 5 predicates (gold; amount; gold+weekend; region) and a cap.
    expect(modelComplexity(exampleModel())).toBe(10);
    expect(modelComplexity(model({}))).toBe(0);
  });
});
