// docs/05: binary search for a threshold. For each amount boundary of a model, code finds the
// nearest observed amounts on either side of it and names the input halfway between, until the two
// sides are one step apart. It only chooses inputs: the real form answers them. Pure.
import type { Observation, SuccessfulObservation } from '../experiment/observation';
import { isMovable, type MovableOperator } from '../threshold-fit';
import { predictCents, PriceOutOfRangeError } from './evaluate';
import {
  AMOUNT_MAX_CENTS,
  AMOUNT_MIN_CENTS,
  AMOUNT_STEP_CENTS,
  inputFingerprint,
  type ExperimentInput,
} from './experiment-input';
import { parseRuleModel, type Predicate, type ValidRuleModel } from './rule-model';
import { scoringSet } from './scoring';

interface Boundary {
  readonly op: MovableOperator;
  readonly value: number;
  /** The conditions of one rule that holds it: the probe must satisfy the others. */
  readonly when: readonly Predicate[];
}

function boundariesOf(model: ValidRuleModel): Boundary[] {
  const found = new Map<string, Boundary>();
  for (const rule of [...model.discountRules, ...model.surchargeRules]) {
    for (const predicate of rule.when) {
      if (predicate.field !== 'amountCents' || !isMovable(predicate.op)) continue;
      const key = `${predicate.op}|${predicate.value}`;
      if (!found.has(key)) found.set(key, { op: predicate.op, value: predicate.value, when: rule.when });
    }
  }
  return [...found.values()];
}

const above = (op: MovableOperator): boolean => op === 'gt' || op === 'gte';

/** The model with this boundary moved so that it holds, or does not hold, at `amount`. */
function side(model: ValidRuleModel, boundary: Boundary, amount: number, holds: boolean): ValidRuleModel | null {
  const inclusive = boundary.op === 'gte' || boundary.op === 'lte';
  const outward = above(boundary.op) ? AMOUNT_STEP_CENTS : -AMOUNT_STEP_CENTS;
  const value = holds ? (inclusive ? amount : amount - outward) : inclusive ? amount + outward : amount;
  if (value < AMOUNT_MIN_CENTS || value > AMOUNT_MAX_CENTS) return null;
  const move = <Rule extends { when: readonly Predicate[] }>(rule: Rule) => ({
    ...rule,
    when: rule.when.map((p) =>
      p.field === 'amountCents' && p.op === boundary.op && p.value === boundary.value ? { ...p, value } : { ...p },
    ),
  });
  const parsed = parseRuleModel({
    ...model,
    discountRules: model.discountRules.map(move),
    surchargeRules: model.surchargeRules.map(move),
  });
  return parsed.ok ? parsed.model : null;
}

/**
 * Whether a real price shows the boundary holding at that input, not holding, or neither: neither
 * when both give one price, or when the model is wrong there for some other reason.
 */
function reading(model: ValidRuleModel, boundary: Boundary, row: SuccessfulObservation): 'holds' | 'not' | null {
  const on = side(model, boundary, row.input.amountCents, true);
  const off = side(model, boundary, row.input.amountCents, false);
  if (!on || !off) return null;
  try {
    const held = predictCents(on, row.input);
    const unheld = predictCents(off, row.input);
    if (held === unheld) return null;
    return row.actualCents === held ? 'holds' : row.actualCents === unheld ? 'not' : null;
  } catch (error) {
    if (error instanceof PriceOutOfRangeError) return null;
    throw error;
  }
}

/** The other inputs of a probe: what the rule requires, and otherwise the plainest order. */
function probeInput(boundary: Boundary, amountCents: number): ExperimentInput {
  const chosen: { -readonly [Key in keyof ExperimentInput]: ExperimentInput[Key] } = {
    amountCents,
    membership: 'standard',
    region: 'domestic',
    weekend: false,
  };
  for (const entry of boundary.when) {
    if (entry.field === 'membership') chosen.membership = entry.value;
    else if (entry.field === 'region') chosen.region = entry.value;
    else if (entry.field === 'weekend') chosen.weekend = entry.value;
  }
  return chosen;
}

/**
 * The next input that would narrow one boundary of the model, or null when none can: every boundary
 * is pinned between neighbouring amounts, cannot be read from prices, or was already asked there.
 * `attempted` holds every input already submitted, whether or not it gave a price.
 */
export function nextBoundaryProbe(
  model: ValidRuleModel,
  observations: readonly Observation[],
  attempted: ReadonlySet<string> = new Set(observations.map((row) => inputFingerprint(row.input as ExperimentInput))),
): ExperimentInput | null {
  const rows = scoringSet(observations);
  for (const boundary of boundariesOf(model)) {
    const readings = rows.flatMap((row) => {
      const found = reading(model, boundary, row);
      return found ? [{ amount: row.input.amountCents, holds: found === 'holds' }] : [];
    });
    // For "more than" the rule holds above the boundary; for "less than", below it.
    const low = readings.filter((entry) => entry.holds !== above(boundary.op)).map((entry) => entry.amount);
    const high = readings.filter((entry) => entry.holds === above(boundary.op)).map((entry) => entry.amount);
    // With nothing read on either side there is no evidence of a boundary to search for.
    if (low.length === 0 && high.length === 0) continue;
    const from = low.length > 0 ? Math.max(...low) : AMOUNT_MIN_CENTS - AMOUNT_STEP_CENTS;
    const to = high.length > 0 ? Math.min(...high) : AMOUNT_MAX_CENTS + AMOUNT_STEP_CENTS;
    // Sides that overlap mean no single boundary explains these prices.
    if (to - from <= AMOUNT_STEP_CENTS) continue;
    const middle = Math.floor((from + to) / 2 / AMOUNT_STEP_CENTS) * AMOUNT_STEP_CENTS;
    const amount = Math.min(to - AMOUNT_STEP_CENTS, Math.max(from + AMOUNT_STEP_CENTS, middle));
    const input = probeInput(boundary, amount);
    if (!attempted.has(inputFingerprint(input))) return input;
  }
  return null;
}
