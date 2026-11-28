// Independent holdout sampling (docs/05). Pure: the caller supplies the unseen pool, the frozen
// model and a seeded random source. Nothing here is available before a model is frozen.
import { createHash } from 'node:crypto';
import { DOMAIN_AMOUNTS, inputFingerprint, MEMBERSHIPS, REGIONS, type ExperimentInput } from './experiment-input';
import { matchesAmount, type ValidRuleModel } from './rule-model';

export const HOLDOUT_SIZE = 30;
export const STRATIFIED_PER_COMBINATION = 2;
export const MAX_BOUNDARY_SAMPLES = 8;

/** An integer from 0 up to, not including, `bound`. */
export type Rng = (bound: number) => number;

const WORD_RANGE = 2 ** 32;

/** Reproducible from the seed alone, and without modulo bias. */
export function seededRng(seed: string): Rng {
  let counter = 0;
  return (bound) => {
    if (!Number.isInteger(bound) || bound < 1 || bound > WORD_RANGE) throw new RangeError('invalid bound');
    const limit = WORD_RANGE - (WORD_RANGE % bound);
    for (;;) {
      const word = createHash('sha256').update(`${seed}:${(counter += 1)}`, 'utf8').digest().readUInt32BE(0);
      if (word < limit) return word % bound;
    }
  };
}

/** Removes and returns one random element. */
function draw<T>(items: T[], rng: Rng): T | undefined {
  return items.length === 0 ? undefined : items.splice(rng(items.length), 1)[0];
}

export const categoryKey = (input: ExperimentInput): string => `${input.membership}|${input.region}|${input.weekend}`;

const COMBINATIONS: readonly string[] = MEMBERSHIPS.flatMap((membership) =>
  REGIONS.flatMap((region) => [false, true].map((weekend) => `${membership}|${region}|${weekend}`)),
);

/** The two domain amounts on either side of each place where one of the model's predicates flips. */
export function boundaryAmounts(model: ValidRuleModel): number[] {
  const found = new Set<number>();
  for (const rule of [...model.discountRules, ...model.surchargeRules]) {
    for (const predicate of rule.when) {
      if (predicate.field !== 'amountCents') continue;
      DOMAIN_AMOUNTS.forEach((amount, index) => {
        const next = DOMAIN_AMOUNTS[index + 1];
        if (next !== undefined && matchesAmount(predicate, amount) !== matchesAmount(predicate, next)) {
          found.add(amount).add(next);
        }
      });
    }
  }
  return [...found].sort((a, b) => a - b);
}

export interface HoldoutPlan {
  /** Distinct unseen inputs in random order, so a run cut short is not biased towards a stratum. */
  readonly inputs: readonly ExperimentInput[];
  readonly distribution: { readonly stratified: number; readonly boundary: number; readonly uniform: number };
}

export function sampleHoldout(options: {
  pool: readonly ExperimentInput[];
  model: ValidRuleModel;
  rng: Rng;
  size?: number;
}): HoldoutPlan {
  const { model, rng } = options;
  const size = Math.min(options.size ?? HOLDOUT_SIZE, HOLDOUT_SIZE);
  const remaining = new Map(options.pool.map((input) => [inputFingerprint(input), input]));
  const chosen: ExperimentInput[] = [];
  const take = (input: ExperimentInput) => {
    remaining.delete(inputFingerprint(input));
    chosen.push(input);
  };

  for (const combination of COMBINATIONS) {
    const stratum = [...remaining.values()].filter((input) => categoryKey(input) === combination);
    for (let i = 0; i < STRATIFIED_PER_COMBINATION && chosen.length < size; i += 1) {
      const picked = draw(stratum, rng);
      if (picked) take(picked);
    }
  }
  const stratified = chosen.length;

  // One boundary amount at a time, so that every threshold gets a turn.
  const groups = boundaryAmounts(model).map((amount) =>
    [...remaining.values()].filter((input) => input.amountCents === amount),
  );
  let boundary = 0;
  let progressed = true;
  while (progressed && boundary < MAX_BOUNDARY_SAMPLES && chosen.length < size) {
    progressed = false;
    for (const group of groups) {
      if (boundary >= MAX_BOUNDARY_SAMPLES || chosen.length >= size) break;
      const picked = draw(group, rng);
      if (!picked) continue;
      take(picked);
      boundary += 1;
      progressed = true;
    }
  }

  const rest = [...remaining.values()];
  while (chosen.length < size) {
    const picked = draw(rest, rng);
    if (!picked) break;
    take(picked);
  }
  const uniform = chosen.length - stratified - boundary;

  const shuffled: ExperimentInput[] = [];
  const bag = [...chosen];
  for (let picked = draw(bag, rng); picked; picked = draw(bag, rng)) shuffled.push(picked);
  return { inputs: shuffled, distribution: { stratified, boundary, uniform } };
}
