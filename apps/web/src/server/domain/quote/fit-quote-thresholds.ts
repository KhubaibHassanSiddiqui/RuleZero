// The general quote language's side of the threshold fit: any whole-number input of the domain.
import { parseQuoteModel, type QuoteDomain, type QuotePredicate, type ValidQuoteModel } from '../../../shared/contract/quote-model';
import { fitThresholds, isMovable, type Assessment, type Fit, type Threshold } from '../threshold-fit';
import { distinctObservations, scoreQuoteModel, type QuoteObservation } from './quote';

function thresholdsOf(model: ValidQuoteModel, domain: QuoteDomain): Threshold[] {
  const found = new Map<string, Threshold>();
  for (const predicate of [...model.charges, ...model.adjustments].flatMap((rule) => rule.when)) {
    const field = domain.fields.find((entry) => entry.key === predicate.field);
    if (field?.kind !== 'integer' || !isMovable(predicate.op) || typeof predicate.value !== 'number') continue;
    found.set(`${field.key}|${predicate.op}|${predicate.value}`, {
      field: field.key,
      op: predicate.op,
      value: predicate.value,
    });
  }
  return [...found.values()];
}

function movedModel(model: ValidQuoteModel, from: Threshold, value: number): unknown {
  const move = <Rule extends { when: readonly QuotePredicate[] }>(rule: Rule) => ({
    ...rule,
    when: rule.when.map((predicate) =>
      predicate.field === from.field && predicate.op === from.op && predicate.value === from.value
        ? { ...predicate, value }
        : { ...predicate },
    ),
  });
  return { ...model, charges: model.charges.map(move), adjustments: model.adjustments.map(move) };
}

/** `observations` must be training observations of this run. */
export function fitQuoteThresholds(
  model: ValidQuoteModel,
  domain: QuoteDomain,
  observations: readonly QuoteObservation[],
): Fit<ValidQuoteModel> | null {
  const rows = distinctObservations(domain, observations);
  const assess = (candidate: unknown): Assessment<ValidQuoteModel> | null => {
    const parsed = parseQuoteModel(candidate, domain);
    if (!parsed.ok) return null;
    const wrong = new Set(scoreQuoteModel(parsed.model, domain, rows).mismatches.map((row) => row.id));
    return { model: parsed.model, matched: new Set(rows.map((row) => row.id).filter((id) => !wrong.has(id))) };
  };
  const start = assess(model);
  if (!start || start.matched.size === rows.length) return null;
  return fitThresholds(
    {
      thresholds: (current) => thresholdsOf(current, domain),
      moved: movedModel,
      assess,
      range: (key) => {
        const field = domain.fields.find((entry) => entry.key === key);
        return field?.kind === 'integer' ? { min: field.min, max: field.max, step: field.step } : null;
      },
      observed: (key) => rows.flatMap((row) => (typeof row.input[key] === 'number' ? [row.input[key]] : [])),
    },
    start,
  );
}
