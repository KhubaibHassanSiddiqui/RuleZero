// Moves a model's number thresholds so that it also explains training observations it missed. This
// is code, not an agent, and it is told apart wherever a result is shown. It is pure, calls no model
// and no target, and sees only what it is handed: training observations, never verification ones.

/** The most candidates a run's records may hold: an adjustment is skipped rather than pass it. */
export const MAX_RECORDED_CANDIDATES = 9;

export const MOVABLE_OPERATORS = ['gt', 'gte', 'lt', 'lte'] as const;
export type MovableOperator = (typeof MOVABLE_OPERATORS)[number];

export const isMovable = (op: string): op is MovableOperator => (MOVABLE_OPERATORS as readonly string[]).includes(op);

/** One boundary of a model. Predicates with the same field, operator and value move together. */
export interface Threshold {
  readonly field: string;
  readonly op: MovableOperator;
  readonly value: number;
}

export interface Assessment<Model> {
  readonly model: Model;
  /** IDs of the distinct training observations the model predicts exactly. */
  readonly matched: ReadonlySet<string>;
}

export interface ThresholdSpace<Model> {
  thresholds(model: Model): readonly Threshold[];
  /** The model with that boundary moved. Not yet validated. */
  moved(model: Model, from: Threshold, value: number): unknown;
  /** Null for something that is not a usable model. */
  assess(candidate: unknown): Assessment<Model> | null;
  /** The legal values of a number field. */
  range(field: string): { readonly min: number; readonly max: number; readonly step: number } | null;
  /** Values of a field that training observed. */
  observed(field: string): readonly number[];
}

export interface Fit<Model> extends Assessment<Model> {
  /** How many boundaries were moved. */
  readonly moves: number;
}

const keyOf = (threshold: Threshold): string => `${threshold.field}|${threshold.op}|${threshold.value}`;

/**
 * The boundary values that divide the observed ones differently: each observed value, and its
 * neighbour on the side that puts the observed value on the other side of the boundary.
 */
function candidateValues<Model>(space: ThresholdSpace<Model>, threshold: Threshold): number[] {
  const range = space.range(threshold.field);
  if (!range) return [];
  const towards = threshold.op === 'gte' || threshold.op === 'lt' ? range.step : -range.step;
  const values = space.observed(threshold.field).flatMap((value) => [value, value + towards]);
  return [...new Set(values)]
    .filter((value) => value !== threshold.value && value >= range.min && value <= range.max)
    .sort((a, b) => a - b);
}

/** True when `next` explains everything `now` does, and more. */
const strictlyBetter = (next: ReadonlySet<string>, now: ReadonlySet<string>): boolean =>
  next.size > now.size && [...now].every((id) => next.has(id));

/**
 * One boundary at a time, each at most once. A move is made only if no matched observation is lost
 * and at least one more is matched. Among those, the most matches win, then the smallest move. The
 * observations usually allow a range of values: this picks the one nearest the model's own.
 * Returns null when nothing improves.
 */
export function fitThresholds<Model>(space: ThresholdSpace<Model>, start: Assessment<Model>): Fit<Model> | null {
  let current = start;
  const settled = new Set<string>();
  const limit = space.thresholds(start.model).length;
  let moves = 0;
  while (moves < limit) {
    let best: { found: Assessment<Model>; distance: number; key: string } | null = null;
    for (const threshold of space.thresholds(current.model)) {
      if (settled.has(keyOf(threshold))) continue;
      for (const value of candidateValues(space, threshold)) {
        const found = space.assess(space.moved(current.model, threshold, value));
        if (!found || !strictlyBetter(found.matched, current.matched)) continue;
        const distance = Math.abs(value - threshold.value);
        const better =
          !best ||
          found.matched.size > best.found.matched.size ||
          (found.matched.size === best.found.matched.size && distance < best.distance);
        if (better) best = { found, distance, key: keyOf({ ...threshold, value }) };
      }
    }
    if (!best) break;
    current = best.found;
    settled.add(best.key);
    moves += 1;
  }
  return moves === 0 ? null : { ...current, moves };
}

/** As above, for a correction that may also have changed values of existing rules. */
export function correctionNote(thresholds: number, values: number): string {
  if (values === 0) return adjustmentNote(thresholds);
  const moved = thresholds > 0 ? `moved ${thresholds} threshold${thresholds === 1 ? '' : 's'} and ` : '';
  return `Code, not an agent, ${moved}changed ${values} rate, surcharge or cap value${values === 1 ? '' : 's'} to fit training results. Others may fit too.`;
}

/** The same wording wherever an adjusted model is named. Kept within an event message. */
export const adjustmentNote = (moves: number): string =>
  `Code, not an agent, moved ${moves} number threshold${moves === 1 ? '' : 's'} to fit training results. Other values may fit them too.`;
