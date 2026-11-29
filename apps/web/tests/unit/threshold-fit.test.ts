// The code-made threshold adjustment, over invented prices. Nothing here comes from a real
// challenge or a real application.
import { describe, expect, it } from 'vitest';
import { predictCents } from '../../src/server/domain/pricing/evaluate';
import { fitRuleThresholds } from '../../src/server/domain/pricing/fit-rule-thresholds';
import type { Predicate } from '../../src/server/domain/pricing/rule-model';
import { fitQuoteThresholds } from '../../src/server/domain/quote/fit-quote-thresholds';
import { predictMinor, type QuoteObservation } from '../../src/server/domain/quote/quote';
import { adjustmentNote } from '../../src/server/domain/threshold-fit';
import { defineDomain, parseQuoteModel, type QuoteInput, type ValidQuoteModel } from '../../src/shared/contract/quote-model';
import { input, model, observed, rule, surcharge, when } from '../fakes/rule-models';

const bulk = (op: 'gt' | 'gte' | 'lt' | 'lte', value: number, bps = 700) =>
  model({ discountRules: [rule('bulk', [when.amount(op, value)], bps)] });
const seen = (truth: ReturnType<typeof model>, ...amounts: number[]) =>
  amounts.map((amountCents) => {
    const row = input({ amountCents });
    return observed(row, predictCents(truth, row));
  });
const boundary = (fitted: ReturnType<typeof model> | undefined): Predicate | undefined =>
  fitted?.discountRules[0]?.when[0];

describe('threshold adjustment, first rule language', () => {
  it('moves a boundary set too high to the nearest value that fits every training row', () => {
    const observations = seen(bulk('gte', 22_000), 15_000, 21_500, 22_700, 40_000);
    const fit = fitRuleThresholds(bulk('gte', 30_000), observations);
    expect(fit?.moves).toBe(1);
    expect(fit?.matched.size).toBe(4);
    // The rows allow anything above 21,500 up to 22,700: the value nearest the model's own is taken.
    expect(boundary(fit?.model)).toEqual({ field: 'amountCents', op: 'gte', value: 22_700 });
  });

  it.each([
    ['gt', 30_000, 22_600],
    ['lt', 10_000, 21_600],
    ['lte', 10_000, 21_500],
  ] as const)('moves a "%s" boundary the right way', (op, wrong, expected) => {
    const truth = bulk(op, 22_000);
    const fit = fitRuleThresholds(bulk(op, wrong), seen(truth, 15_000, 21_500, 22_700, 40_000));
    expect(boundary(fit?.model)).toEqual({ field: 'amountCents', op, value: expected });
    expect(fit?.matched.size).toBe(4);
  });

  it('changes nothing when the model already fits, or when no move explains more', () => {
    const observations = seen(bulk('gte', 22_000), 15_000, 22_700);
    expect(fitRuleThresholds(bulk('gte', 22_000), observations)).toBeNull();
    // A wrong rate cannot be repaired by moving a boundary.
    expect(fitRuleThresholds(bulk('gte', 22_000, 300), observations)).toBeNull();
    expect(fitRuleThresholds(model({}), observations)).toBeNull();
  });

  it('never gives up a row it already matched to gain others', () => {
    // Two rows would be gained by moving down, but the row at 25,000 pays full price.
    const at = (amountCents: number, actualCents: number) => observed(input({ amountCents }), actualCents);
    const observations = [at(21_000, 19_530), at(22_000, 20_460), at(25_000, 25_000), at(31_000, 28_830)];
    expect(fitRuleThresholds(bulk('gte', 30_000), observations)).toBeNull();
  });

  it('learns nothing from verification or manual rows, or from failed ones', () => {
    const truth = bulk('gte', 22_000);
    const training = seen(truth, 15_000, 40_000);
    const row = input({ amountCents: 22_700 });
    const price = predictCents(truth, row);
    const others = [
      observed(row, price, 'HOLDOUT'),
      observed(row, price, 'MANUAL'),
      observed(row, null),
    ];
    expect(fitRuleThresholds(bulk('gte', 30_000), [...training, ...others])).toBeNull();
  });

  it('moves predicates that share a boundary together and leaves other conditions alone', () => {
    const pair = (value: number) =>
      model({
        discountRules: [rule('bulk', [when.amount('gte', value)], 700)],
        surchargeRules: [surcharge('big', [when.amount('gte', value), when.region('international')], 900)],
      });
    const rows = [
      input({ amountCents: 15_000, region: 'international' }),
      input({ amountCents: 22_700, region: 'international' }),
      input({ amountCents: 40_000 }),
    ];
    const observations = rows.map((row) => observed(row, predictCents(pair(22_000), row)));
    const fit = fitRuleThresholds(pair(30_000), observations);
    expect(fit?.moves).toBe(1);
    expect(fit?.model.surchargeRules[0]?.when).toEqual([when.amount('gte', 22_700), when.region('international')]);
  });
});

const shop = defineDomain({
  fields: [
    { key: 'pages', kind: 'integer', min: 4, max: 200, step: 4 },
    { key: 'bound', kind: 'flag' },
  ],
});
const quote = (op: 'gt' | 'gte', value: number): ValidQuoteModel => {
  const parsed = parseQuoteModel(
    {
      schemaVersion: 2,
      charges: [{ id: 'p', when: [], amountMinor: 7, perUnitOf: 'pages' }],
      adjustments: [{ id: 'v', when: [{ field: 'pages', op, value }], bps: -1_000 }],
    },
    shop,
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
  return parsed.model;
};
const quoted = (truth: ValidQuoteModel, ...pages: number[]): QuoteObservation[] =>
  pages.map((count) => {
    const row: QuoteInput = { pages: count, bound: false };
    return { id: `p${count}`, input: row, actualMinor: predictMinor(truth, shop, row) };
  });

describe('threshold adjustment, general rule language', () => {
  it('moves a boundary on the domain grid until the training rows fit', () => {
    const fit = fitQuoteThresholds(quote('gt', 160), shop, quoted(quote('gt', 100), 40, 100, 104, 180));
    expect(fit?.model.adjustments[0]?.when).toEqual([{ field: 'pages', op: 'gt', value: 100 }]);
    expect(fit?.matched.size).toBe(4);
    expect(fit?.moves).toBe(1);
  });

  it('changes nothing when the model already fits or no boundary explains more', () => {
    const rows = quoted(quote('gte', 100), 40, 120);
    expect(fitQuoteThresholds(quote('gte', 100), shop, rows)).toBeNull();
    expect(fitQuoteThresholds(quote('gte', 160), shop, quoted(quote('gte', 100), 40, 80))).toBeNull();
  });
});

describe('the note', () => {
  it('names code as the author and stays within an event message and a limitation', () => {
    expect(adjustmentNote(1)).toContain('Code, not an agent, moved 1 number threshold to fit');
    expect(adjustmentNote(12).length).toBeLessThanOrEqual(200);
  });
});
