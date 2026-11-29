// The parity corpus of the general quote language: invented domains and invented rules. Nothing here
// describes any real application.
import { seededRng, type Rng } from '../../src/server/domain/pricing/holdout';
import {
  defineDomain,
  fieldValues,
  parseQuoteModel,
  type QuoteDomain,
  type QuoteModel,
  type ValidQuoteModel,
} from '../../src/shared/contract/quote-model';

export const PRINT = defineDomain({
  fields: [
    { key: 'pages', kind: 'integer', min: 4, max: 200, step: 4 },
    { key: 'paper', kind: 'choice', values: ['plain', 'gloss', 'card'] },
    { key: 'bound', kind: 'flag' },
  ],
});

export const COURIER = defineDomain({
  fields: [
    { key: 'distance', kind: 'integer', min: 0, max: 1_000, step: 5 },
    { key: 'items', kind: 'integer', min: 1, max: 10, step: 1 },
    { key: 'tier', kind: 'choice', values: ['basic', 'pro plus', 'Top-tier_2'] },
    { key: 'night', kind: 'flag' },
  ],
});

/** Numbers large enough that the sum times the factor passes the 64-bit range. */
export const BULK = defineDomain({
  fields: [
    { key: 'units', kind: 'integer', min: 0, max: 1_000_000, step: 20_000 },
    { key: 'grade', kind: 'choice', values: ['A1', 'B 2'] },
    { key: 'rush', kind: 'flag' },
  ],
});

export interface CorpusModel {
  readonly name: string;
  readonly domain: QuoteDomain;
  readonly model: ValidQuoteModel;
}

export const DOMAINS: readonly { readonly id: string; readonly domain: QuoteDomain }[] = [
  { id: 'print', domain: PRINT },
  { id: 'courier', domain: COURIER },
  { id: 'bulk', domain: BULK },
];

/** How many models each domain has in the corpus. */
const PER_DOMAIN = 21;

type Rule = QuoteModel['charges'][number];
type Adjustment = QuoteModel['adjustments'][number];
type When = Rule['when'];

const charge = (id: string, amountMinor: number, when: When = [], perUnitOf: string | null = null): Rule => ({
  id,
  when,
  amountMinor,
  perUnitOf,
});
const adjustment = (id: string, bps: number, when: When = []): Adjustment => ({ id, when, bps });

function valid(candidate: unknown, domain: QuoteDomain): ValidQuoteModel {
  const parsed = parseQuoteModel(candidate, domain);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
  return parsed.model;
}

const quote = (domain: QuoteDomain, charges: Rule[], adjustments: Adjustment[] = []): ValidQuoteModel =>
  valid({ schemaVersion: 2, charges, adjustments }, domain);

/** The model the deliberate faults are planted in. */
export const quoteMutationModel = (): ValidQuoteModel =>
  quote(
    PRINT,
    [
      charge('a', 7, [], 'pages'),
      charge('b', 450, [{ field: 'bound', op: 'eq', value: true }]),
      charge('c', 33, [{ field: 'pages', op: 'gte', value: 120 }]),
    ],
    [adjustment('d', -1_250, [{ field: 'paper', op: 'eq', value: 'gloss' }]), adjustment('e', 5)],
  );

function edges(): CorpusModel[] {
  const print = (name: string, model: ValidQuoteModel): CorpusModel => ({ name, domain: PRINT, model });
  const bulk = (name: string, model: ValidQuoteModel): CorpusModel => ({ name, domain: BULK, model });
  const operators: When = [
    { field: 'pages', op: 'gt', value: 20 },
    { field: 'pages', op: 'lte', value: 160 },
    { field: 'pages', op: 'lt', value: 180 },
    { field: 'pages', op: 'gte', value: 8 },
  ];
  return [
    // 1 less 50% is 0.5, which rounds up to 1.
    print('exact-half', quote(PRINT, [charge('a', 1)], [adjustment('h', -5_000)])),
    print('negative-sum', quote(PRINT, [charge('a', 100), charge('n', -101, [{ field: 'bound', op: 'eq', value: true }])])),
    print(
      'negative-factor',
      quote(PRINT, [charge('a', 100)], [adjustment('x', -10_000), adjustment('y', -1, [{ field: 'bound', op: 'eq', value: true }])]),
    ),
    print('zero-factor', quote(PRINT, [charge('a', 100)], [adjustment('x', -10_000)])),
    print('operators', quote(PRINT, [charge('a', 5, operators, 'pages'), charge('b', -2, [{ field: 'paper', op: 'eq', value: 'card' }])])),
    print('equal-number', quote(PRINT, [charge('a', 9, [{ field: 'pages', op: 'eq', value: 100 }]), charge('b', 1)])),
    print('flag-off', quote(PRINT, [charge('a', 12, [{ field: 'bound', op: 'eq', value: false }], 'pages'), charge('b', 3)])),
    bulk('past-64-bits', quote(BULK, [charge('a', 100_000_000, [], 'units')], [adjustment('x', 100_000)])),
    bulk('back-under-the-limit', quote(BULK, [charge('a', 100_000_000, [], 'units')], [adjustment('x', -9_999)])),
    bulk('exactly-the-limit', quote(BULK, [charge('a', 100_000_000), charge('b', 100_000_000, [{ field: 'rush', op: 'eq', value: true }])], [adjustment('x', 90_000)])),
    bulk('one-over-the-limit', quote(BULK, [charge('a', 100_000_000), charge('b', 1, [{ field: 'rush', op: 'eq', value: true }])], [adjustment('x', 90_000)])),
  ];
}

const pick = <T>(items: readonly T[], rng: Rng): T => items[rng(items.length)] as T;

function randomModel(domain: QuoteDomain, rng: Rng): ValidQuoteModel | null {
  const numbers = domain.fields.filter((field) => field.kind === 'integer');
  const predicate = () => {
    const field = pick(domain.fields, rng);
    return {
      field: field.key,
      op: field.kind === 'integer' ? pick(['eq', 'gt', 'gte', 'lt', 'lte', 'gte', 'lt'] as const, rng) : ('eq' as const),
      value: pick(fieldValues(field), rng),
    };
  };
  const conditions = () => Array.from({ length: pick([0, 1, 1, 1, 2, 2, 3, 4], rng) }, predicate);
  const scale = pick([100, 5_000, 200_000], rng);
  const charges = Array.from({ length: 1 + rng(rng(4) === 0 ? 12 : 5) }, (_, index) =>
    charge(
      `c${index}`,
      rng(scale) - (rng(8) === 0 ? scale : 0),
      conditions(),
      numbers.length > 0 && rng(3) === 0 ? pick(numbers, rng).key : null,
    ),
  );
  const adjustments = Array.from({ length: rng(5) }, (_, index) =>
    adjustment(`a${index}`, pick([-5_000, -1_250, -33, 1, 5, 750, 2_500, 10_000], rng) + rng(7), conditions()),
  );
  const parsed = parseQuoteModel({ schemaVersion: 2, charges, adjustments }, domain);
  return parsed.ok ? parsed.model : null;
}

/** Hand-written edge cases, then seeded random models until every domain has its share. */
export function quoteParityModels(): CorpusModel[] {
  const corpus = edges();
  for (const { id, domain } of DOMAINS) {
    const rng = seededRng(`quote-parity-${id}`);
    let have = corpus.filter((entry) => entry.domain === domain).length;
    while (have < PER_DOMAIN) {
      const model = randomModel(domain, rng);
      if (!model) continue;
      corpus.push({ name: `random-${id}-${have}`, domain, model });
      have += 1;
    }
  }
  return corpus;
}
