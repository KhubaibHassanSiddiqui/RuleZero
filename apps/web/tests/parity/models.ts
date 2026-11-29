// Synthetic test models only: hand-written ones for each rule of the language, and seeded random
// ones for combinations nobody thought of. Nothing here comes from a target or its settings.
import { parseRuleModel, type Predicate, type ValidRuleModel } from '../../src/shared/contract/rule-model';
import { exampleModel, model, rule, surcharge, when } from '../fakes/rule-models';

export const RANDOM_SEED = 20_261_129;
export const RANDOM_MODELS = 80;

export interface NamedModel {
  readonly name: string;
  readonly model: ValidRuleModel;
}

const standard: Predicate = { field: 'membership', op: 'eq', value: 'standard' };

/** Eight discounts and four surcharges, four conditions each: the largest the language allows. */
function largest(capBps: number | null, bps: (index: number) => number): ValidRuleModel {
  const conditions = (index: number) => [
    when.amount('gte', 100 + index * 1_000),
    when.amount('lte', 50_000 - index * 700),
    index % 2 === 0 ? when.gold : standard,
    when.weekend(index % 4 < 2),
  ];
  return model({
    discountRules: Array.from({ length: 8 }, (_, i) => rule(`d${i}`, conditions(i), bps(i))),
    surchargeRules: Array.from({ length: 4 }, (_, i) => surcharge(`s${i}`, conditions(i + 8), 100_000)),
    discountCapBps: capBps,
  });
}

export const HANDWRITTEN: readonly NamedModel[] = [
  { name: 'fixture-example', model: exampleModel() },
  { name: 'no-rules', model: model({}) },
  { name: 'no-rules-zero-cap', model: model({ discountCapBps: 0 }) },
  {
    name: 'zero-effects',
    model: model({ discountRules: [rule('a', [], 0)], surchargeRules: [surcharge('b', [], 0)] }),
  },
  // dollars × 50 bps: $1.00 less 0.5% is 99.5 cents, which rounds up. So does every odd dollar.
  { name: 'half-up-every-odd-dollar', model: model({ discountRules: [rule('a', [], 50)] }) },
  { name: 'one-basis-point', model: model({ discountRules: [rule('a', [], 1)] }) },
  { name: 'all-but-one-basis-point', model: model({ discountRules: [rule('a', [], 9_999)] }) },
  { name: 'full-discount', model: model({ discountRules: [rule('a', [], 10_000)] }) },
  ...(['eq', 'gte', 'lte', 'gt', 'lt'] as const).map((op) => ({
    name: `amount-${op}`,
    model: model({
      discountRules: [rule('a', [when.amount(op, 20_000)], 1_234)],
      surchargeRules: [surcharge('b', [when.amount(op, 30_000)], 777)],
    }),
  })),
  {
    // Thresholds between whole dollars, and at both ends of the range.
    name: 'amount-between-dollars-and-ends',
    model: model({
      discountRules: [
        rule('a', [when.amount('gt', 10_050)], 100),
        rule('b', [when.amount('lt', 10_050)], 200),
        rule('c', [when.amount('eq', 100)], 300),
        rule('d', [when.amount('eq', 50_000)], 400),
        rule('e', [when.amount('lte', 100)], 500),
        rule('f', [when.amount('gte', 50_000)], 600),
      ],
    }),
  },
  {
    name: 'each-category',
    model: model({
      discountRules: [
        rule('a', [standard], 100),
        rule('b', [when.gold], 200),
        rule('c', [when.region('domestic')], 300),
        rule('d', [when.region('international')], 400),
        rule('e', [when.weekend(true)], 500),
        rule('f', [when.weekend(false)], 600),
      ],
    }),
  },
  {
    name: 'regional-exclusion-and-surcharges',
    model: model({
      discountRules: [
        rule('a', [when.gold, when.region('domestic')], 1_500),
        rule('b', [when.weekend(true), when.region('domestic'), when.amount('gte', 25_000)], 750),
      ],
      surchargeRules: [
        surcharge('c', [when.region('international')], 1_299),
        surcharge('d', [when.region('international'), when.weekend(true)], 1),
        surcharge('e', [when.amount('lt', 5_000)], 250),
      ],
    }),
  },
  {
    name: 'cap-below-the-sum',
    model: model({
      discountRules: [rule('a', [], 3_000), rule('b', [when.gold], 3_000), rule('c', [when.weekend(true)], 3_333)],
      discountCapBps: 4_321,
    }),
  },
  {
    name: 'sum-above-100-percent',
    model: model({ discountRules: [rule('a', [], 9_000), rule('b', [when.gold], 8_000)] }),
  },
  {
    name: 'cap-of-100-percent',
    model: model({ discountRules: [rule('a', [], 9_000), rule('b', [], 8_999)], discountCapBps: 10_000 }),
  },
  { name: 'largest-rules-uncapped', model: largest(null, () => 10_000) },
  { name: 'largest-rules-capped', model: largest(3_333, (i) => 1_111 + i) },
  {
    // The largest numerator (50,000 × 10,000) and the largest price the language can reach.
    name: 'largest-intermediates',
    model: model({
      surchargeRules: Array.from({ length: 4 }, (_, i) => surcharge(`s${i}`, [when.amount('gte', 100 + i)], 100_000)),
    }),
  },
];

/** A small seeded generator, so that a failing random model can be made again. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function randomModels(count = RANDOM_MODELS, seed = RANDOM_SEED): NamedModel[] {
  const random = mulberry32(seed);
  const upTo = (max: number) => Math.floor(random() * (max + 1));
  const pick = <T>(values: readonly [T, ...T[]]): T => values[upTo(values.length - 1)] ?? values[0];
  const predicate = (): Predicate =>
    pick<() => Predicate>([
      () => when.amount(pick(['eq', 'gte', 'lte', 'gt', 'lt']), pick([100 + upTo(499) * 100, 100 + upTo(49_900)])),
      () => (random() < 0.5 ? when.gold : standard),
      () => when.region(pick(['domestic', 'international'])),
      () => when.weekend(random() < 0.5),
    ])();
  const conditions = () => Array.from({ length: pick([0, 1, 1, 2, 2, 3, 4]) }, predicate);
  const bps = () => pick([upTo(10_000), upTo(2_000), 50 * upTo(40), 0, 10_000]);
  const found: NamedModel[] = [];
  while (found.length < count) {
    const parsed = parseRuleModel({
      schemaVersion: 1,
      discountRules: Array.from({ length: upTo(8) }, (_, i) => rule(`d${i}`, conditions(), bps())),
      surchargeRules: Array.from({ length: upTo(4) }, (_, i) =>
        surcharge(`s${i}`, conditions(), pick([upTo(100_000), upTo(2_000), 0])),
      ),
      discountCapBps: pick([null, upTo(10_000), upTo(3_000)]),
    });
    // Impossible and duplicate rules are refused by the language, so such draws are dropped.
    if (parsed.ok) found.push({ name: `random-${found.length}`, model: parsed.model });
  }
  return found;
}

export const parityModels = (): NamedModel[] => [...HANDWRITTEN, ...randomModels()];

/** Every rule of the example is reachable, and each mutation below changes at least one price. */
export const mutationModel = (): ValidRuleModel =>
  model({
    discountRules: [
      rule('a', [], 50),
      rule('b', [when.gold, when.weekend(true)], 800),
      rule('c', [when.amount('gte', 15_000)], 500),
      rule('d', [when.gold], 1_000),
    ],
    surchargeRules: [surcharge('e', [when.region('international')], 500)],
    discountCapBps: 2_000,
  });
