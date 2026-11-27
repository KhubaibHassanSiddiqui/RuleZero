// Candidate scoring, ranking, evidence checks and the unseen-input pool (docs/05, T07 part).
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashRuleModel } from '../../src/server/domain/pricing/canonical';
import { predictCents } from '../../src/server/domain/pricing/evaluate';
import { inputFingerprint } from '../../src/server/domain/pricing/experiment-input';
import {
  compareScores,
  InconsistentEvidenceError,
  rankCandidates,
  scoreRuleModel,
  scoringSet,
  type ModelScore,
} from '../../src/server/domain/pricing/scoring';
import { unseenInputPool } from '../../src/server/domain/pricing/unseen-pool';
import { exampleModel, input, model, observed, rule, when } from '../fakes/rule-models';

const rows = [
  input({ amountCents: 10_000 }),
  input({ amountCents: 20_000, membership: 'gold', weekend: true }),
  input({ amountCents: 20_000, region: 'international' }),
];
const truth = exampleModel();
const observations = rows.map((row) => observed(row, predictCents(truth, row)));
const ids = observations.map((entry) => entry.id);
const proposal = (candidate: unknown, evidenceIds: string[] = ids) => ({ model: candidate, evidenceIds });

describe('scoring', () => {
  it('reports matches, residuals and each mismatch with its exact signed difference', () => {
    // Expected prices 10000, 16000, 19500; a model with no rules predicts the cart amount.
    expect(scoreRuleModel(model({}), observations)).toMatchObject({
      exactMatches: 1,
      total: 3,
      totalAbsoluteResidualCents: 4_500,
      maxAbsoluteResidualCents: 4_000,
      complexity: 0,
      mismatches: [
        { observationId: ids[1], actualCents: 16_000, predictedCents: 20_000, differenceCents: 4_000 },
        { observationId: ids[2], actualCents: 19_500, predictedCents: 20_000, differenceCents: 500 },
      ],
    });
    expect(scoreRuleModel(truth, observations)).toMatchObject({ exactMatches: 3, mismatches: [] });
  });

  it('reports a negative difference when a model predicts too little', () => {
    const [mismatch] = scoreRuleModel(model({ discountRules: [rule('a', [], 100)] }), observations.slice(0, 1))
      .mismatches;
    expect(mismatch?.differenceCents).toBe(-100);
  });

  it('scores only successful training rows, once per distinct input', () => {
    const noisy = [
      ...observations,
      observed(rows[0] ?? input(), 10_000), // intentional repeat
      observed(input({ amountCents: 300 }), null),
      observed(input({ amountCents: 400 }), 400, 'HOLDOUT'),
      observed(input({ amountCents: 500 }), 500, 'MANUAL'),
    ];
    expect(scoringSet(noisy).map((entry) => entry.id)).toEqual(ids);
    expect(scoreRuleModel(truth, noisy).total).toBe(3);
  });

  it('refuses to score evidence in which one input has two prices', () => {
    const conflicting = [...observations, observed(rows[0] ?? input(), 9_999)];
    expect(() => scoreRuleModel(truth, conflicting)).toThrow(InconsistentEvidenceError);
  });

  it('orders by matches, then residual, then complexity, then hash', () => {
    const score = (patch: Partial<ModelScore>): ModelScore => ({
      modelHash: 'b',
      exactMatches: 5,
      total: 10,
      totalAbsoluteResidualCents: 100,
      maxAbsoluteResidualCents: 100,
      complexity: 4,
      mismatches: [],
      ...patch,
    });
    const ordered = [
      score({ exactMatches: 6, totalAbsoluteResidualCents: 900, complexity: 20, modelHash: 'z' }),
      score({ totalAbsoluteResidualCents: 99, complexity: 20, modelHash: 'y' }),
      score({ complexity: 3, modelHash: 'x' }),
      score({ modelHash: 'a' }),
      score({ modelHash: 'b' }),
    ];
    expect([...ordered].reverse().sort(compareScores)).toEqual(ordered);
    expect(compareScores(score({}), score({}))).toBe(0);
  });

  it('breaks a full tie by canonical hash, whatever order the proposals arrive in', () => {
    // Both are wrong in the same way on a single standard weekday order.
    const left = model({ discountRules: [rule('a', [when.gold], 1_000)] });
    const right = model({ discountRules: [rule('a', [when.weekend(true)], 1_000)] });
    const only = observations.slice(0, 1);
    const expected = [hashRuleModel(left), hashRuleModel(right)].sort();
    for (const order of [
      [left, right],
      [right, left],
    ]) {
      const ranking = rankCandidates(
        order.map((candidate) => proposal(candidate, ids.slice(0, 1))),
        only,
      );
      expect(ranking.ranked.map((entry) => entry.score.modelHash)).toEqual(expected);
    }
  });
});

describe('ranking', () => {
  it('ranks the exact model first and keeps at most three distinct candidates', () => {
    const candidates = [
      model({}),
      model({ discountRules: [rule('a', [when.gold], 2_000)] }),
      model({ discountRules: [rule('a', [when.gold], 1_000)] }),
      model({ discountRules: [rule('other', [when.gold], 1_000)] }), // same canonical form
      truth,
    ];
    const ranking = rankCandidates(
      candidates.map((candidate) => proposal(candidate)),
      observations,
    );
    expect(ranking.ranked).toHaveLength(3);
    expect(ranking.ranked[0]).toMatchObject({ proposalIndex: 4, score: { exactMatches: 3 } });
    expect(ranking.rejected).toContainEqual({ proposalIndex: 3, reason: 'DUPLICATE' });
    expect(ranking.rejected.filter((entry) => entry.reason === 'BELOW_CUTOFF')).toHaveLength(1);
  });

  it('rejects an invalid model without scoring it', () => {
    const ranking = rankCandidates([proposal({ schemaVersion: 1 })], observations);
    expect(ranking.ranked).toEqual([]);
    expect(ranking.rejected[0]).toMatchObject({ proposalIndex: 0, reason: 'INVALID_MODEL' });
  });

  const failed = observed(input({ amountCents: 900 }), null);
  const heldOut = observed(input({ amountCents: 800 }), 800, 'HOLDOUT');

  it.each([
    ['an invented ID', [randomUUID()]],
    ['no evidence', []],
    ['a failed observation', [failed.id]],
    ['a holdout observation', [heldOut.id]],
    ['one real and one invented ID', [ids[0] ?? '', randomUUID()]],
    ['more than 70 IDs', Array.from({ length: 71 }, () => ids[0] ?? '')],
  ])('rejects a candidate citing %s', (_label, evidenceIds) => {
    const ranking = rankCandidates([proposal(truth, evidenceIds)], [...observations, failed, heldOut]);
    expect(ranking).toEqual({ ranked: [], rejected: [{ proposalIndex: 0, reason: 'INVALID_EVIDENCE' }] });
  });
});

describe('unseen-input pool', () => {
  it('excludes every attempted training input, including failed ones', () => {
    const attempted = [rows[0] ?? input(), input({ amountCents: 300 })];
    const pool = unseenInputPool([
      observed(attempted[0] ?? input(), 10_000),
      observed(attempted[1] ?? input(), null),
      observed(input({ amountCents: 400 }), 400, 'MANUAL'),
    ]);
    expect(pool).toHaveLength(3_998);
    const keys = new Set(pool.map(inputFingerprint));
    for (const row of attempted) expect(keys.has(inputFingerprint(row))).toBe(false);
    expect(keys.has(inputFingerprint(input({ amountCents: 400 })))).toBe(true);
  });
});
