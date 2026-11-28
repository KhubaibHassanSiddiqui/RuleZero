import { describe, expect, it } from 'vitest';
import { AttemptBudget } from '../../src/server/application/experiment-run';
import {
  boundaryAmounts,
  categoryKey,
  sampleHoldout,
  seededRng,
} from '../../src/server/domain/pricing/holdout';
import { enumerateInputDomain, inputFingerprint } from '../../src/server/domain/pricing/experiment-input';
import { unseenInputPool } from '../../src/server/domain/pricing/unseen-pool';
import { summarizeHoldout, type HoldoutOutcome } from '../../src/server/domain/run/verification';
import { input, model, observed, rule, when } from '../fakes/rule-models';

const domain = enumerateInputDomain();
const thresholds = model({
  discountRules: [
    rule('volume', [when.amount('gte', 12_345)], 100),
    rule('large', [when.amount('gt', 40_000)], 100),
  ],
});
const sample = (seed: string, pool = domain, candidate = thresholds) =>
  sampleHoldout({ pool, model: candidate, rng: seededRng(seed) });

describe('seeded random source', () => {
  it('is reproducible from its seed, differs between seeds and stays in range', () => {
    const draw = (seed: string) => {
      const rng = seededRng(seed);
      return Array.from({ length: 200 }, () => rng(7));
    };
    expect(draw('a')).toEqual(draw('a'));
    expect(draw('a')).not.toEqual(draw('b'));
    expect(new Set(draw('a'))).toEqual(new Set([0, 1, 2, 3, 4, 5, 6]));
    for (const bound of [0, -1, 1.5, 2 ** 33]) expect(() => seededRng('a')(bound)).toThrow(RangeError);
  });
});

describe('holdout sampling', () => {
  it('finds the amounts either side of every threshold, including ones off the dollar grid', () => {
    expect(boundaryAmounts(thresholds)).toEqual([12_300, 12_400, 40_000, 40_100]);
    expect(boundaryAmounts(model({ discountRules: [rule('one', [when.amount('eq', 5_000)], 1)] }))).toEqual([
      4_900, 5_000, 5_100,
    ]);
    expect(boundaryAmounts(model({}))).toEqual([]);
  });

  it('takes 30 distinct inputs: 16 stratified, 8 at boundaries and the rest uniform', () => {
    const plan = sample('seed-1');
    expect(plan.distribution).toEqual({ stratified: 16, boundary: 8, uniform: 6 });
    expect(new Set(plan.inputs.map(inputFingerprint)).size).toBe(30);
    const perCategory = new Map<string, number>();
    for (const entry of plan.inputs) perCategory.set(categoryKey(entry), (perCategory.get(categoryKey(entry)) ?? 0) + 1);
    expect(perCategory.size).toBe(8);
    for (const total of perCategory.values()) expect(total).toBeGreaterThanOrEqual(2);
    const near = new Set(boundaryAmounts(thresholds));
    const atBoundaries = plan.inputs.filter((entry) => near.has(entry.amountCents));
    expect(atBoundaries.length).toBeGreaterThanOrEqual(8);
    // Every threshold gets a turn.
    expect(new Set(atBoundaries.map((entry) => entry.amountCents)).size).toBe(4);
  });

  it('is fixed by its seed', () => {
    expect(sample('seed-1')).toEqual(sample('seed-1'));
    expect(sample('seed-1').inputs).not.toEqual(sample('seed-2').inputs);
  });

  it('never samples an attempted training input, even a failed one', () => {
    const first = sample('seed-1');
    const attempted = first.inputs.map((entry, index) => observed(entry, index % 2 ? null : 100));
    const again = sample('seed-1', unseenInputPool(attempted));
    const used = new Set(first.inputs.map(inputFingerprint));
    expect(again.inputs.filter((entry) => used.has(inputFingerprint(entry)))).toEqual([]);
    expect(again.inputs).toHaveLength(30);
  });

  it('fills deficits from whatever is left, and never more than the pool holds', () => {
    const oneCategory = domain.filter((entry) => categoryKey(entry) === categoryKey(input()));
    expect(sample('s', oneCategory, model({})).distribution).toEqual({ stratified: 2, boundary: 0, uniform: 28 });
    expect(sample('s', domain.slice(0, 5), model({})).inputs).toHaveLength(5);
    expect(sample('s', [], model({})).inputs).toEqual([]);
    expect(sampleHoldout({ pool: domain, model: model({}), rng: seededRng('s'), size: 99 }).inputs).toHaveLength(30);
  });
});

describe('holdout attempt limit', () => {
  it('stays at 30 even when exploration used almost nothing', () => {
    const budget = new AttemptBudget();
    for (let i = 0; i < 3; i += 1) expect(budget.tryConsume('TRAIN')).toBe(true);
    let submitted = 0;
    while (budget.tryConsume('HOLDOUT')) submitted += 1;
    expect(submitted).toBe(30);
    expect(budget.used).toBe(33);
  });
});

describe('verification summary', () => {
  const outcome = (predictedCents: number, actualCents: number | null, amountCents = 100): HoldoutOutcome => ({
    input: input({ amountCents }),
    observationId: 'id',
    predictedCents,
    actualCents,
    errorCode: actualCents === null ? 'TARGET_TIMEOUT' : null,
  });

  it('counts accuracy over successful comparisons only', () => {
    const outcomes = [outcome(100, 100), outcome(100, 90, 900), outcome(100, null, 50_000), outcome(200, 230)];
    expect(summarizeHoldout(outcomes)).toEqual({
      attempted: 4,
      valid: 3,
      passed: 1,
      failed: 2,
      targetErrors: 1,
      accuracy: 1 / 3,
      maeCents: 40 / 3,
      maxErrorCents: 30,
      coverage: { categoryCombinations: 1, minAmountCents: 100, maxAmountCents: 900 },
      sufficientEvidence: false,
    });
  });

  it('gives no score without a successful comparison', () => {
    expect(summarizeHoldout([outcome(1, null)])).toMatchObject({
      accuracy: null,
      maeCents: null,
      maxErrorCents: null,
      sufficientEvidence: false,
    });
  });

  it('needs twenty successful comparisons to be sufficient', () => {
    const many = (n: number) => Array.from({ length: n }, () => outcome(1, 1));
    expect(summarizeHoldout(many(19)).sufficientEvidence).toBe(false);
    expect(summarizeHoldout(many(20)).sufficientEvidence).toBe(true);
  });
});
