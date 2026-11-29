// The first rule language's side of the threshold fit: its only number field is the amount.
import type { Observation } from '../experiment/observation';
import { fitThresholds, isMovable, type Assessment, type Fit, type Threshold } from '../threshold-fit';
import { PriceOutOfRangeError } from './evaluate';
import { AMOUNT_MAX_CENTS, AMOUNT_MIN_CENTS, AMOUNT_STEP_CENTS } from './experiment-input';
import { parseRuleModel, type Predicate, type ValidRuleModel } from './rule-model';
import { scoreRuleModel, scoringSet } from './scoring';

const rulesOf = (model: ValidRuleModel): readonly { when: readonly Predicate[] }[] => [
  ...model.discountRules,
  ...model.surchargeRules,
];

function thresholdsOf(model: ValidRuleModel): Threshold[] {
  const found = new Map<string, Threshold>();
  for (const predicate of rulesOf(model).flatMap((rule) => rule.when)) {
    if (predicate.field !== 'amountCents' || !isMovable(predicate.op)) continue;
    found.set(`${predicate.op}|${predicate.value}`, { field: predicate.field, op: predicate.op, value: predicate.value });
  }
  return [...found.values()];
}

function movedModel(model: ValidRuleModel, from: Threshold, value: number): unknown {
  const move = <Rule extends { when: readonly Predicate[] }>(rule: Rule) => ({
    ...rule,
    when: rule.when.map((predicate) =>
      predicate.field === from.field && predicate.op === from.op && predicate.value === from.value
        ? { ...predicate, value }
        : { ...predicate },
    ),
  });
  return {
    ...model,
    discountRules: model.discountRules.map(move),
    surchargeRules: model.surchargeRules.map(move),
  };
}

/** `observations` must be this run's evidence; only successful training rows are scored. */
export function fitRuleThresholds(
  model: ValidRuleModel,
  observations: readonly Observation[],
): Fit<ValidRuleModel> | null {
  const rows = scoringSet(observations);
  const assess = (candidate: unknown): Assessment<ValidRuleModel> | null => {
    const parsed = parseRuleModel(candidate);
    if (!parsed.ok) return null;
    try {
      const wrong = new Set(scoreRuleModel(parsed.model, rows).mismatches.map((entry) => entry.observationId));
      return { model: parsed.model, matched: new Set(rows.map((row) => row.id).filter((id) => !wrong.has(id))) };
    } catch (error) {
      if (error instanceof PriceOutOfRangeError) return null;
      throw error;
    }
  };
  const start = assess(model);
  if (!start || start.matched.size === rows.length) return null;
  return fitThresholds(
    {
      thresholds: thresholdsOf,
      moved: movedModel,
      assess,
      range: () => ({ min: AMOUNT_MIN_CENTS, max: AMOUNT_MAX_CENTS, step: AMOUNT_STEP_CENTS }),
      observed: () => rows.map((row) => row.input.amountCents),
    },
    start,
  );
}
