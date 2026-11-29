// Code's correction of an agent's model and its binary search for thresholds, over invented prices.
// The sweep draws its hidden settings at random; nothing comes from a real challenge or application.
import { describe, expect, it } from 'vitest';
import { nextBoundaryProbe } from '../../src/server/domain/pricing/boundary-probe';
import { predictCents } from '../../src/server/domain/pricing/evaluate';
import { enumerateInputDomain, inputFingerprint, type ExperimentInput } from '../../src/server/domain/pricing/experiment-input';
import { fitRuleModel } from '../../src/server/domain/pricing/fit-rule-model';
import { fitRuleThresholds } from '../../src/server/domain/pricing/fit-rule-thresholds';
import { seededRng, type Rng } from '../../src/server/domain/pricing/holdout';
import type { ValidRuleModel } from '../../src/server/domain/pricing/rule-model';
import type { Observation } from '../../src/server/domain/experiment/observation';
import { correctionNote } from '../../src/server/domain/threshold-fit';
import { input, model, observed, rule, surcharge, when } from '../fakes/rule-models';

interface Settings {
  readonly gold: number;
  readonly weekend: number;
  readonly bulk: number;
  readonly threshold: number;
  readonly fee: number;
  readonly cap: number | null;
}

const build = (s: Settings): ValidRuleModel =>
  model({
    discountRules: [
      rule('g', [when.gold], s.gold),
      rule('w', [when.gold, when.weekend(true)], s.weekend),
      rule('b', [when.amount('gte', s.threshold)], s.bulk),
    ],
    surchargeRules: [surcharge('i', [when.region('international')], s.fee)],
    discountCapBps: s.cap,
  });

const row = (amountCents: number, gold = false, abroad = false, weekend = false): ExperimentInput =>
  input({
    amountCents,
    membership: gold ? 'gold' : 'standard',
    region: abroad ? 'international' : 'domestic',
    weekend,
  });

/** A sparse but varied first look, as a run's early experiments give. */
const LOOK: readonly ExperimentInput[] = [
  row(100), row(5_000), row(10_000), row(20_000), row(30_000), row(45_000),
  row(5_000, true), row(20_000, true), row(40_000, true),
  row(5_000, true, false, true), row(10_000, true, false, true), row(45_000, true, false, true),
  row(30_000, true, false, true), row(10_000, false, true), row(25_000, false, true, true),
  row(10_000, false, false, true), row(20_000, true, true), row(50_000, true, true, true),
];

const domain = enumerateInputDomain();
const same = (a: ValidRuleModel, b: ValidRuleModel) => domain.every((i) => predictCents(a, i) === predictCents(b, i));
const ask = (truth: ValidRuleModel, i: ExperimentInput): Observation => observed(i, predictCents(truth, i));

/** What a run does before freezing: search the thresholds, then correct the agent's own model. */
function refine(truth: ValidRuleModel, guess: ValidRuleModel, search: boolean, limit = 12) {
  const evidence = LOOK.map((i) => ask(truth, i));
  const asked = new Set(LOOK.map(inputFingerprint));
  let probes = 0;
  while (search && probes < limit) {
    const next = nextBoundaryProbe(fitRuleModel(guess, evidence)?.model ?? guess, evidence, asked);
    if (!next) break;
    asked.add(inputFingerprint(next));
    evidence.push(ask(truth, next));
    probes += 1;
  }
  return { model: fitRuleModel(guess, evidence)?.model ?? guess, evidence, probes };
}

const step = (rng: Rng, from: number, to: number) => from + 100 * rng((to - from) / 100 + 1);

function randomCase(rng: Rng) {
  const gold = step(rng, 500, 1_500);
  const bulk = step(rng, 300, 1_200);
  const weekend = step(rng, 300, 1_200);
  // Half the cases have a cap that bites only when all three discounts apply.
  const cap = rng(2) === 0 ? null : step(rng, gold + Math.max(weekend, bulk), gold + weekend + bulk - 100);
  const truth: Settings = { gold, weekend, bulk, threshold: step(rng, 6_000, 40_000), fee: step(rng, 200, 2_000), cap };
  // The kind of mistake a model reply makes: the boundary is off, and a hidden cap is explained away
  // by a smaller weekend rate that suits only the large orders.
  const guess: Settings = {
    ...truth,
    threshold: step(rng, 6_000, 40_000),
    weekend: cap === null ? step(rng, 300, 1_200) : Math.max(0, cap - gold - bulk),
    cap: null,
  };
  return { truth: build(truth), guess: build(guess) };
}

describe('the sweep over random hidden settings', () => {
  it('corrects wrong boundaries and hidden caps far more often with the threshold search than without', () => {
    const rng = seededRng('refinement-sweep');
    const total = 100;
    let alreadyRight = 0;
    let fitOnly = 0;
    let searched = 0;
    let thresholdsOnly = 0;
    let mostProbes = 0;
    for (let index = 0; index < total; index += 1) {
      const { truth, guess } = randomCase(rng);
      if (same(guess, truth)) alreadyRight += 1;
      if (same(fitRuleThresholds(guess, LOOK.map((i) => ask(truth, i)))?.model ?? guess, truth)) thresholdsOnly += 1;
      if (same(refine(truth, guess, false).model, truth)) fitOnly += 1;
      const result = refine(truth, guess, true);
      mostProbes = Math.max(mostProbes, result.probes);
      if (same(result.model, truth)) searched += 1;
    }
    process.stdout.write(
      `refinement sweep: ${total} random cases; exact on all ${domain.length} inputs: agent model as given ${alreadyRight}, ` +
        `thresholds moved only ${thresholdsOnly}, values and thresholds without search ${fitOnly}, ` +
        `with threshold search ${searched}; most search inputs in one case ${mostProbes}\n`,
    );
    expect(searched).toBeGreaterThan(fitOnly);
    expect(searched).toBeGreaterThanOrEqual(80);
  }, 60_000);

  it('never leaves a training row it matched unmatched', () => {
    const rng = seededRng('refinement-no-regression');
    for (let index = 0; index < 40; index += 1) {
      const { truth, guess } = randomCase(rng);
      const evidence = LOOK.map((i) => ask(truth, i));
      const fit = fitRuleModel(guess, evidence);
      if (!fit) continue;
      for (const entry of evidence) {
        const was = predictCents(guess, entry.input) === entry.actualCents;
        if (was) expect(predictCents(fit.model, entry.input as ExperimentInput)).toBe(entry.actualCents);
      }
      expect(fit.model.discountRules.map((r) => [r.id, r.when.length])).toEqual(
        guess.discountRules.map((r) => [r.id, r.when.length]),
      );
      expect(fit.model.surchargeRules).toHaveLength(guess.surchargeRules.length);
    }
  });
});

describe('correcting values', () => {
  const truth = build({ gold: 900, weekend: 700, bulk: 600, threshold: 18_000, fee: 800, cap: null });

  it('changes nothing for a single unexplained row, which could justify any value', () => {
    const guess = build({ gold: 900, weekend: 300, bulk: 600, threshold: 18_000, fee: 800, cap: null });
    const one = [row(5_000), row(5_000, true), row(10_000, true, false, true)].map((i) => ask(truth, i));
    expect(fitRuleModel(guess, one)).toBeNull();
  });

  it('adds no rule: a missing one stays missing', () => {
    const missing = model({ discountRules: [rule('g', [when.gold], 900)] });
    const rows = [row(5_000), row(30_000), row(40_000), row(10_000, false, true), row(5_000, true)].map((i) => ask(truth, i));
    const fit = fitRuleModel(missing, rows);
    expect(fit?.model.discountRules.length ?? 1).toBe(1);
    expect(fit?.model.surchargeRules.length ?? 0).toBe(0);
  });

  it('says what code changed, within a limitation', () => {
    expect(correctionNote(1, 0)).toContain('moved 1 number threshold');
    expect(correctionNote(2, 3)).toContain('moved 2 thresholds and changed 3 rate, surcharge or cap values');
    expect(correctionNote(0, 1)).toContain('Code, not an agent, changed 1 rate, surcharge or cap value to fit');
    expect(correctionNote(12, 12).length).toBeLessThanOrEqual(200);
  });
});

describe('the threshold search', () => {
  const truth = build({ gold: 900, weekend: 700, bulk: 600, threshold: 18_300, fee: 800, cap: null });
  const guess = build({ gold: 900, weekend: 700, bulk: 600, threshold: 30_000, fee: 800, cap: null });

  it('pins a boundary between neighbouring amounts, in logarithmically many inputs', () => {
    const result = refine(truth, guess, true);
    expect(result.probes).toBeLessThanOrEqual(8);
    expect(same(result.model, truth)).toBe(true);
    const asked = new Set(result.evidence.map((e) => (e.input as ExperimentInput).amountCents));
    expect([asked.has(18_200), asked.has(18_300)]).toEqual([true, true]);
  });

  it('asks only what the rule requires, and nothing once every boundary is pinned or there is none', () => {
    const next = nextBoundaryProbe(guess, LOOK.map((i) => ask(truth, i)));
    expect(next).toMatchObject({ membership: 'standard', region: 'domestic', weekend: false });
    expect(next && next.amountCents % 100).toBe(0);
    expect(nextBoundaryProbe(model({ discountRules: [rule('g', [when.gold], 900)] }), [ask(truth, row(5_000))])).toBeNull();
    const pinned = [row(18_200), row(18_300)].map((i) => ask(truth, i));
    expect(nextBoundaryProbe(truth, pinned)).toBeNull();
  });

  it('stops where an input it would ask was already asked and told it nothing', () => {
    const evidence = [row(10_000), row(30_000)].map((i) => ask(truth, i));
    const next = nextBoundaryProbe(truth, evidence);
    expect(next).not.toBeNull();
    expect(
      nextBoundaryProbe(truth, evidence, new Set([...evidence.map((e) => inputFingerprint(e.input as ExperimentInput)), inputFingerprint(next as ExperimentInput)])),
    ).toBeNull();
  });
});
