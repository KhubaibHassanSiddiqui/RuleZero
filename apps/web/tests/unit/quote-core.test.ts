// The general quote language over an invented print shop. No number or structure here comes from
// any real target.
import { describe, expect, it } from 'vitest';
import { seededRng } from '../../src/server/domain/pricing/holdout';
import {
  enumerateQuoteInputs,
  hashQuoteModel,
  InconsistentQuoteError,
  predictMinor,
  QuoteOutOfRangeError,
  quoteBoundaries,
  quoteFingerprint,
  quoteStratum,
  rankQuoteModels,
  sampleQuoteHoldout,
  scoreQuoteModel,
} from '../../src/server/domain/quote/quote';
import {
  defineDomain,
  inputSchemaFor,
  parseQuoteModel,
  type QuoteInput,
  type QuoteModel,
  type ValidQuoteModel,
} from '../../src/shared/contract/quote-model';

const shop = defineDomain({
  fields: [
    { key: 'pages', kind: 'integer', min: 4, max: 200, step: 4 },
    { key: 'paper', kind: 'choice', values: ['plain', 'gloss', 'card'] },
    { key: 'bound', kind: 'flag' },
  ],
});

const model: QuoteModel = {
  schemaVersion: 2,
  charges: [
    { id: 'p', when: [], amountMinor: 7, perUnitOf: 'pages' },
    { id: 'c', when: [{ field: 'paper', op: 'eq', value: 'card' }], amountMinor: 3, perUnitOf: 'pages' },
    { id: 'b', when: [{ field: 'bound', op: 'eq', value: true }], amountMinor: 450, perUnitOf: null },
  ],
  adjustments: [{ id: 'v', when: [{ field: 'pages', op: 'gte', value: 120 }], bps: -1250 }],
};

const valid = (candidate: unknown): ValidQuoteModel => {
  const parsed = parseQuoteModel(candidate, shop);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
  return parsed.model;
};
const order = (pages: number, paper = 'plain', bound = false): QuoteInput => ({ pages, paper, bound });

describe('quote domain', () => {
  it('refuses a domain it cannot describe', () => {
    const integer = { key: 'n', kind: 'integer', min: 1, max: 9, step: 1 };
    for (const fields of [
      [],
      [integer, integer],
      [{ ...integer, step: 3 }],
      [{ ...integer, max: 1 }],
      [{ key: 'c', kind: 'choice', values: ['a', 'a'] }],
      [{ ...integer, max: 1_000_000 }],
      Array.from({ length: 6 }, (_, i) => ({ key: `f${i}`, kind: 'flag' })),
    ]) {
      expect(() => defineDomain({ fields }), JSON.stringify(fields)).toThrow();
    }
  });

  it('accepts exactly its own inputs and lists each once', () => {
    const schema = inputSchemaFor(shop);
    expect(schema.safeParse(order(8)).success).toBe(true);
    for (const bad of [order(6), order(204), order(8, 'foil'), { ...order(8), extra: 1 }, { pages: 8, bound: true }]) {
      expect(schema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    const all = enumerateQuoteInputs(shop);
    expect(all).toHaveLength(50 * 3 * 2);
    expect(new Set(all.map((input) => quoteFingerprint(shop, input))).size).toBe(300);
  });
});

describe('quote model', () => {
  it('computes charges, then one adjustment, rounding half up once', () => {
    const priced = valid(model);
    expect(predictMinor(priced, shop, order(40))).toBe(280);
    expect(predictMinor(priced, shop, order(40, 'card', true))).toBe(40 * 10 + 450);
    expect(predictMinor(priced, shop, order(116))).toBe(812);
    // 124 pages: 868 × 0.875 = 759.5, which rounds up.
    expect(predictMinor(priced, shop, order(124))).toBe(760);
  });

  it('rejects a negative or oversized result instead of clamping it', () => {
    const negative = valid({ ...model, charges: [{ id: 'n', when: [], amountMinor: -1, perUnitOf: null }] });
    expect(() => predictMinor(negative, shop, order(8))).toThrow(QuoteOutOfRangeError);
    const huge = valid({ ...model, charges: [{ id: 'h', when: [], amountMinor: 100_000_000, perUnitOf: 'pages' }] });
    expect(() => predictMinor(huge, shop, order(200))).toThrow(QuoteOutOfRangeError);
  });

  it.each([
    ['UNKNOWN_FIELD', { when: [{ field: 'colour', op: 'eq', value: true }] }],
    ['WRONG_OPERATOR', { when: [{ field: 'paper', op: 'gt', value: 'card' }] }],
    ['WRONG_VALUE', { when: [{ field: 'paper', op: 'eq', value: 'foil' }] }],
    ['WRONG_VALUE', { when: [{ field: 'pages', op: 'gt', value: 999 }] }],
    ['NOT_A_NUMBER_FIELD', { perUnitOf: 'paper' }],
    ['UNKNOWN_FIELD', { perUnitOf: 'sheets' }],
    [
      'IMPOSSIBLE_CONDITION',
      {
        when: [
          { field: 'pages', op: 'gt', value: 100 },
          { field: 'pages', op: 'lt', value: 104 },
        ],
      },
    ],
  ])('refuses %s', (code, patch) => {
    const charge = { id: 'x', when: [], amountMinor: 1, perUnitOf: null, ...patch };
    const parsed = parseQuoteModel({ ...model, charges: [charge] }, shop);
    expect(parsed.ok ? [] : parsed.issues.map((issue) => issue.code)).toContain(code);
  });

  it('refuses extra keys, text as an amount, duplicate rules and an empty model', () => {
    const [first] = model.charges;
    for (const candidate of [
      { ...model, formula: 'pages * 7' },
      { ...model, charges: [{ ...first, amountMinor: '7' }] },
      { ...model, charges: [] },
      { ...model, charges: [first, { ...first, id: 'q' }] },
      { ...model, charges: [first, { ...first, amountMinor: 9 }] },
    ]) {
      expect(parseQuoteModel(candidate, shop).ok, JSON.stringify(candidate)).toBe(false);
    }
  });

  it('gives one identity whatever the order and names of the rules', () => {
    const renamed = {
      ...model,
      charges: [...model.charges].reverse().map((charge, index) => ({ ...charge, id: `z${index}` })),
    };
    expect(hashQuoteModel(valid(renamed))).toBe(hashQuoteModel(valid(model)));
    const changed = { ...model, adjustments: [] };
    expect(hashQuoteModel(valid(changed))).not.toBe(hashQuoteModel(valid(model)));
  });
});

describe('quote scoring and holdout', () => {
  const priced = valid(model);
  const rows = [order(8), order(40, 'card'), order(160, 'gloss', true)].map((input, index) => ({
    id: `o${index}`,
    input,
    actualMinor: predictMinor(priced, shop, input),
  }));

  it('ranks the model that explains the observations first, and ignores an invalid one', () => {
    const worse = { ...model, adjustments: [] };
    const ranked = rankQuoteModels([{ nonsense: true }, worse, model, worse], shop, rows);
    expect(ranked.map((entry) => entry.score.exactMatches)).toEqual([3, 2]);
    expect(ranked[0]?.score.mismatches).toEqual([]);
    expect(ranked[1]?.score.mismatches[0]?.input).toEqual(order(160, 'gloss', true));
  });

  it('counts a repeated input once, and refuses two prices for it', () => {
    const again = { id: 'again', input: order(8), actualMinor: rows[0]?.actualMinor ?? 0 };
    expect(scoreQuoteModel(priced, shop, [...rows, again]).total).toBe(3);
    expect(() => scoreQuoteModel(priced, shop, [...rows, { ...again, actualMinor: 1 }])).toThrow(InconsistentQuoteError);
  });

  it('samples 30 unseen inputs over every combination and both sides of each threshold', () => {
    expect(quoteBoundaries(priced, shop)).toEqual([
      { field: 'pages', value: 116 },
      { field: 'pages', value: 120 },
    ]);
    const attempted = rows.map((row) => row.input);
    const sample = () => sampleQuoteHoldout({ domain: shop, attempted, model: priced, rng: seededRng('seed') });
    const plan = sample();
    expect(sample()).toEqual(plan);
    const keys = plan.inputs.map((input) => quoteFingerprint(shop, input));
    expect(new Set(keys).size).toBe(30);
    expect(attempted.some((input) => keys.includes(quoteFingerprint(shop, input)))).toBe(false);
    expect(new Set(plan.inputs.map((input) => quoteStratum(shop, input))).size).toBe(6);
    expect(plan.inputs.filter((input) => input['pages'] === 116 || input['pages'] === 120).length).toBeGreaterThanOrEqual(2);
    expect(plan.distribution.stratified + plan.distribution.boundary + plan.distribution.uniform).toBe(30);
  });
});
