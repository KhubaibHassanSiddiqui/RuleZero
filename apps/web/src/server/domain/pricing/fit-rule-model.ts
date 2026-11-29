// Code's own correction of an agent's model, from training evidence only: boundaries (see
// fit-rule-thresholds), and the values of rules the agent already wrote. It never adds or removes a
// rule or a condition. A change is kept only if every matched row stays matched; a change of a rate,
// surcharge or cap must also explain at least two more rows, so one row alone cannot justify it.
import type { Observation, SuccessfulObservation } from '../experiment/observation';
import type { Assessment } from '../threshold-fit';
import { evaluateRuleModel, PriceOutOfRangeError } from './evaluate';
import { fitRuleThresholds } from './fit-rule-thresholds';
import { parseRuleModel, type RuleModel, type ValidRuleModel } from './rule-model';
import { scoreRuleModel, scoringSet } from './scoring';

/** The fewest additional rows a changed rate, surcharge or cap must explain. */
export const MIN_ROWS_FOR_VALUE_CHANGE = 2;
const MAX_VALUE_CHANGES = 4;
const BPS_MAX = 10_000;
const SURCHARGE_MAX = 100_000;

export interface RuleFit extends Assessment<ValidRuleModel> {
  /** How many boundaries were moved. */
  readonly thresholds: number;
  /** How many rates, surcharges or caps were changed. */
  readonly values: number;
}

function assessor(rows: readonly SuccessfulObservation[]) {
  return (candidate: unknown): Assessment<ValidRuleModel> | null => {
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
}

interface Change {
  readonly candidate: RuleModel;
  /** How many values it touches: a single change is preferred to a pair that explains as much. */
  readonly size: number;
  readonly distance: number;
}

const copy = (model: ValidRuleModel): RuleModel => structuredClone(model);

/** The total discount, in basis points, that a row's real price implies, given the surcharges. */
const impliedBps = (row: SuccessfulObservation, surchargeCents: number): number =>
  Math.round(((row.input.amountCents - (row.actualCents - surchargeCents)) * BPS_MAX) / row.input.amountCents);

/**
 * Every value the unexplained rows point to: for a rule that applies to such a row, the rate or
 * surcharge that would close its gap; for the cap, each total discount some row's price implies; and
 * a rate together with a cap, since a cap can hide a rate on the rows that reach it.
 */
function changes(model: ValidRuleModel, rows: readonly SuccessfulObservation[], wrong: ReadonlySet<string>): Change[] {
  const rates = new Map<string, { index: number; value: number }>();
  const surcharges = new Map<string, { index: number; value: number }>();
  const caps = new Set<number>();
  for (const row of rows) {
    const found = evaluateRuleModel(model, row.input);
    const implied = impliedBps(row, found.surchargeCents);
    if (implied >= 0 && implied <= BPS_MAX) caps.add(implied);
    if (!wrong.has(row.id)) continue;
    model.discountRules.forEach((rule, index) => {
      if (!found.matchedRuleIds.includes(rule.id)) return;
      const value = rule.discountBps + implied - found.appliedDiscountBps;
      if (value >= 0 && value <= BPS_MAX && value !== rule.discountBps) rates.set(`${index}:${value}`, { index, value });
    });
    model.surchargeRules.forEach((rule, index) => {
      if (!found.matchedRuleIds.includes(rule.id)) return;
      const value = rule.surchargeCents + row.actualCents - found.finalCents;
      if (value >= 0 && value <= SURCHARGE_MAX && value !== rule.surchargeCents) {
        surcharges.set(`${index}:${value}`, { index, value });
      }
    });
  }

  const all: Change[] = [];
  const capValues = [...caps].sort((a, b) => a - b).filter((value) => value !== model.discountCapBps);
  const capDistance = (value: number) => Math.abs(value - (model.discountCapBps ?? BPS_MAX));
  for (const cap of capValues) {
    all.push({ candidate: { ...copy(model), discountCapBps: cap }, size: 1, distance: capDistance(cap) });
  }
  for (const { index, value } of rates.values()) {
    const rate = copy(model);
    const rule = rate.discountRules[index];
    if (!rule) continue;
    const distance = Math.abs(value - rule.discountBps);
    rule.discountBps = value;
    all.push({ candidate: rate, size: 1, distance });
    for (const cap of capValues) {
      all.push({ candidate: { ...rate, discountCapBps: cap }, size: 2, distance: distance + capDistance(cap) });
    }
  }
  for (const { index, value } of surcharges.values()) {
    const candidate = copy(model);
    const rule = candidate.surchargeRules[index];
    if (!rule) continue;
    const distance = Math.abs(value - rule.surchargeCents);
    rule.surchargeCents = value;
    all.push({ candidate, size: 1, distance });
  }
  return all;
}

/** The best allowed value change: most rows explained, then fewest values, then the smallest change. */
function valueChange(
  current: Assessment<ValidRuleModel>,
  rows: readonly SuccessfulObservation[],
): { found: Assessment<ValidRuleModel>; size: number } | null {
  const assess = assessor(rows);
  const wrong = new Set(rows.map((row) => row.id).filter((id) => !current.matched.has(id)));
  let best: { found: Assessment<ValidRuleModel>; size: number; distance: number } | null = null;
  let options: Change[];
  try {
    options = changes(current.model, rows, wrong);
  } catch (error) {
    if (error instanceof PriceOutOfRangeError) return null;
    throw error;
  }
  for (const option of options) {
    const found = assess(option.candidate);
    if (!found || found.matched.size < current.matched.size + MIN_ROWS_FOR_VALUE_CHANGE) continue;
    if (![...current.matched].every((id) => found.matched.has(id))) continue;
    const better =
      !best ||
      found.matched.size > best.found.matched.size ||
      (found.matched.size === best.found.matched.size &&
        (option.size < best.size || (option.size === best.size && option.distance < best.distance)));
    if (better) best = { found, size: option.size, distance: option.distance };
  }
  return best && { found: best.found, size: best.size };
}

/** `observations` must be this run's evidence; only successful training rows are used. Null: no change. */
export function fitRuleModel(model: ValidRuleModel, observations: readonly Observation[]): RuleFit | null {
  const rows = scoringSet(observations);
  const start = assessor(rows)(model);
  if (!start) return null;
  let current = start;
  let thresholds = 0;
  let values = 0;
  while (current.matched.size < rows.length) {
    const moved = fitRuleThresholds(current.model, rows);
    if (moved) {
      current = moved;
      thresholds += moved.moves;
    }
    const changed = values < MAX_VALUE_CHANGES ? valueChange(current, rows) : null;
    if (changed) {
      current = changed.found;
      values += changed.size;
    }
    if (!moved && !changed) break;
  }
  return thresholds + values === 0 ? null : { ...current, thresholds, values };
}
