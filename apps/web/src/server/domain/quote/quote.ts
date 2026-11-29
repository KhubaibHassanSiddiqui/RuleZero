// Evaluation, identity, the input space and scoring of the general quote language. Pure: integer
// minor units, BigInt for the multiplication, no I/O and no generated code.
import { createHash } from 'node:crypto';
import {
  canonicalizeQuoteModel,
  fieldValues,
  inputSchemaFor,
  matchesPredicate,
  MAX_PRICE_MINOR,
  parseQuoteModel,
  type QuoteDomain,
  type QuoteInput,
  type QuotePredicate,
  type ValidQuoteModel,
} from '../../../shared/contract/quote-model';
import { HOLDOUT_SIZE, MAX_BOUNDARY_SAMPLES, STRATIFIED_PER_COMBINATION, type Rng } from '../pricing/holdout';

const SCALE = 10_000n;

export class QuoteOutOfRangeError extends Error {
  override readonly name = 'QuoteOutOfRangeError';
  constructor() {
    super('price is outside the supported range');
  }
}

const applies = (rule: { when: readonly QuotePredicate[] }, input: QuoteInput): boolean =>
  rule.when.every((predicate) => matchesPredicate(predicate, input));

/**
 * round-half-up(sum of charges × (10000 + sum of adjustments) / 10000), rounding once. A negative
 * sum or result is rejected, never clamped: it means the model does not describe a price.
 */
export function predictMinor(model: ValidQuoteModel, domain: QuoteDomain, untrusted: QuoteInput): number {
  const input = inputSchemaFor(domain).parse(untrusted);
  let sum = 0n;
  for (const charge of model.charges) {
    if (!applies(charge, input)) continue;
    const units = charge.perUnitOf === null ? 1 : input[charge.perUnitOf];
    if (typeof units !== 'number') throw new QuoteOutOfRangeError();
    sum += BigInt(charge.amountMinor) * BigInt(units);
  }
  const bps = model.adjustments.reduce((total, rule) => total + (applies(rule, input) ? rule.bps : 0), 0);
  const factor = SCALE + BigInt(bps);
  if (sum < 0n || factor < 0n) throw new QuoteOutOfRangeError();
  const result = (sum * factor + SCALE / 2n) / SCALE;
  if (result > BigInt(MAX_PRICE_MINOR)) throw new QuoteOutOfRangeError();
  return Number(result);
}

export const hashQuoteModel = (model: ValidQuoteModel): string =>
  createHash('sha256').update(canonicalizeQuoteModel(model), 'utf8').digest('hex');

/** Canonical identity of an input, in the domain's field order. */
export const quoteFingerprint = (domain: QuoteDomain, input: QuoteInput): string =>
  JSON.stringify(domain.fields.map((field) => input[field.key]));

/** Every legal input, in a stable order. A domain is small enough to list by construction. */
export function enumerateQuoteInputs(domain: QuoteDomain): QuoteInput[] {
  return domain.fields.reduce<QuoteInput[]>(
    (rows, field) => rows.flatMap((row) => fieldValues(field).map((value) => ({ ...row, [field.key]: value }))),
    [{}],
  );
}

/** The combination of every input that is not a number. */
export const quoteStratum = (domain: QuoteDomain, input: QuoteInput): string =>
  JSON.stringify(domain.fields.flatMap((field) => (field.kind === 'integer' ? [] : [input[field.key]])));

export interface QuoteObservation {
  readonly id: string;
  readonly input: QuoteInput;
  readonly actualMinor: number;
}

export interface QuoteScore {
  readonly modelHash: string;
  readonly exactMatches: number;
  /** Distinct observed inputs. */
  readonly total: number;
  readonly totalAbsoluteResidualMinor: number;
  readonly complexity: number;
  readonly mismatches: readonly (QuoteObservation & { readonly predictedMinor: number | null })[];
}

export class InconsistentQuoteError extends Error {
  override readonly name = 'InconsistentQuoteError';
  constructor() {
    super('the same input was observed with different prices');
  }
}

/** One row for each distinct input. Two prices for one input end the comparison. */
export function distinctObservations(domain: QuoteDomain, rows: readonly QuoteObservation[]): QuoteObservation[] {
  const byInput = new Map<string, QuoteObservation>();
  for (const row of rows) {
    const key = quoteFingerprint(domain, row.input);
    const first = byInput.get(key);
    if (!first) byInput.set(key, row);
    else if (first.actualMinor !== row.actualMinor) throw new InconsistentQuoteError();
  }
  return [...byInput.values()];
}

export const quoteComplexity = (model: ValidQuoteModel): number =>
  [...model.charges, ...model.adjustments].reduce((sum, rule) => sum + 1 + rule.when.length, 0);

export function scoreQuoteModel(
  model: ValidQuoteModel,
  domain: QuoteDomain,
  rows: readonly QuoteObservation[],
): QuoteScore {
  let residual = 0;
  const mismatches: (QuoteObservation & { predictedMinor: number | null })[] = [];
  const set = distinctObservations(domain, rows);
  for (const row of set) {
    let predictedMinor: number | null;
    try {
      predictedMinor = predictMinor(model, domain, row.input);
    } catch (error) {
      if (!(error instanceof QuoteOutOfRangeError)) throw error;
      predictedMinor = null;
    }
    if (predictedMinor === row.actualMinor) continue;
    // A prediction that is no price at all counts as wrong by the whole observed amount.
    residual += Math.abs((predictedMinor ?? 0) - row.actualMinor);
    mismatches.push({ ...row, predictedMinor });
  }
  return {
    modelHash: hashQuoteModel(model),
    exactMatches: set.length - mismatches.length,
    total: set.length,
    totalAbsoluteResidualMinor: residual,
    complexity: quoteComplexity(model),
    mismatches,
  };
}

/** Most exact matches, then lowest total residual, then lowest complexity, then canonical hash. */
export const compareQuoteScores = (left: QuoteScore, right: QuoteScore): number =>
  right.exactMatches - left.exactMatches ||
  left.totalAbsoluteResidualMinor - right.totalAbsoluteResidualMinor ||
  left.complexity - right.complexity ||
  (left.modelHash < right.modelHash ? -1 : left.modelHash > right.modelHash ? 1 : 0);

/** Parses untrusted candidates, drops invalid ones and repeats, and ranks the rest. */
export function rankQuoteModels(
  candidates: readonly unknown[],
  domain: QuoteDomain,
  rows: readonly QuoteObservation[],
): { model: ValidQuoteModel; score: QuoteScore }[] {
  const ranked = new Map<string, { model: ValidQuoteModel; score: QuoteScore }>();
  for (const candidate of candidates) {
    const parsed = parseQuoteModel(candidate, domain);
    if (!parsed.ok) continue;
    const score = scoreQuoteModel(parsed.model, domain, rows);
    if (!ranked.has(score.modelHash)) ranked.set(score.modelHash, { model: parsed.model, score });
  }
  return [...ranked.values()].sort((a, b) => compareQuoteScores(a.score, b.score));
}

/** The domain values on either side of each place where one of the model's number conditions flips. */
export function quoteBoundaries(model: ValidQuoteModel, domain: QuoteDomain): { field: string; value: number }[] {
  const found = new Map<string, { field: string; value: number }>();
  for (const rule of [...model.charges, ...model.adjustments]) {
    for (const predicate of rule.when) {
      const field = domain.fields.find((entry) => entry.key === predicate.field);
      if (field?.kind !== 'integer') continue;
      const values = fieldValues(field) as number[];
      values.forEach((value, index) => {
        const next = values[index + 1];
        if (next === undefined) return;
        const at = (n: number) => matchesPredicate(predicate, { [field.key]: n });
        if (at(value) === at(next)) return;
        for (const side of [value, next]) found.set(`${field.key}:${side}`, { field: field.key, value: side });
      });
    }
  }
  return [...found.values()].sort((a, b) => a.field.localeCompare(b.field) || a.value - b.value);
}

const draw = <T>(items: T[], rng: Rng): T | undefined =>
  items.length === 0 ? undefined : items.splice(rng(items.length), 1)[0];

/**
 * An independent sample of inputs never attempted, chosen only after a model is frozen: each
 * combination of the non-number inputs, then both sides of the model's thresholds, then uniform.
 */
export function sampleQuoteHoldout(options: {
  domain: QuoteDomain;
  attempted: readonly QuoteInput[];
  model: ValidQuoteModel;
  rng: Rng;
  size?: number;
}): { inputs: QuoteInput[]; distribution: { stratified: number; boundary: number; uniform: number } } {
  const { domain, model, rng } = options;
  const size = Math.min(options.size ?? HOLDOUT_SIZE, HOLDOUT_SIZE);
  const used = new Set(options.attempted.map((input) => quoteFingerprint(domain, input)));
  const remaining = new Map(
    enumerateQuoteInputs(domain)
      .map((input) => [quoteFingerprint(domain, input), input] as const)
      .filter(([key]) => !used.has(key)),
  );
  const chosen: QuoteInput[] = [];
  const take = (input: QuoteInput) => {
    remaining.delete(quoteFingerprint(domain, input));
    chosen.push(input);
  };

  const strata = new Map<string, QuoteInput[]>();
  for (const input of remaining.values()) {
    const key = quoteStratum(domain, input);
    strata.set(key, [...(strata.get(key) ?? []), input]);
  }
  // Boundaries keep their share even when there are many combinations.
  const stratifiedLimit = Math.max(0, size - MAX_BOUNDARY_SAMPLES);
  for (let pass = 0; pass < STRATIFIED_PER_COMBINATION; pass += 1) {
    for (const group of strata.values()) {
      if (chosen.length >= stratifiedLimit) break;
      const picked = draw(group, rng);
      if (picked) take(picked);
    }
  }
  const stratified = chosen.length;

  const groups = quoteBoundaries(model, domain).map(({ field, value }) =>
    [...remaining.values()].filter((input) => input[field] === value),
  );
  let boundary = 0;
  let progressed = true;
  while (progressed && boundary < MAX_BOUNDARY_SAMPLES && chosen.length < size) {
    progressed = false;
    for (const group of groups) {
      if (boundary >= MAX_BOUNDARY_SAMPLES || chosen.length >= size) break;
      let picked = draw(group, rng);
      while (picked && !remaining.has(quoteFingerprint(domain, picked))) picked = draw(group, rng);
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

  const bag = [...chosen];
  const inputs: QuoteInput[] = [];
  for (let picked = draw(bag, rng); picked; picked = draw(bag, rng)) inputs.push(picked);
  return { inputs, distribution: { stratified, boundary, uniform } };
}
