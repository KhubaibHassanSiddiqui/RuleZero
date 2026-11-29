// Both run flows when the agents keep a boundary in the wrong place: code adjusts it from training
// evidence before anything is frozen or verified. Scripted replies, invented prices.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { candidatesOf } from '../../src/client/run/view-model';
import type { QuoteBrowser } from '../../src/server/application/quote-run';
import type { ObservationPhase } from '../../src/server/domain/experiment/observation';
import { predictCents } from '../../src/server/domain/pricing/evaluate';
import { enumerateInputDomain, type ExperimentInput } from '../../src/server/domain/pricing/experiment-input';
import type { ValidRuleModel } from '../../src/server/domain/pricing/rule-model';
import { model as validModel, rule, surcharge, when } from '../fakes/rule-models';
import { predictMinor } from '../../src/server/domain/quote/quote';
import { defineDomain, parseQuoteModel, type QuoteInput } from '../../src/shared/contract/quote-model';
import { quoteBatch, quoteProposal, runQuoteHarness } from '../fakes/quote-harness';
import { batch, mapControls, order, propose, runHarness, type Scripts } from '../fakes/scripted-agents';
import { tableTarget, targetCents } from '../fakes/table-browser';

type Events = readonly { type: string; payload: unknown }[];

/** The adjustment is announced before the freeze, and every verification input comes after it. */
function expectAdjustedBeforeVerification(events: Events) {
  const types = events.map((event) => event.type);
  const adjusted = events.findIndex(
    (event) => event.type === 'warning' && (event.payload as { code: string }).code === 'THRESHOLD_ADJUSTED',
  );
  const frozen = types.indexOf('model_frozen');
  const holdout = events.findIndex(
    (event) =>
      event.type === 'experiment_result' &&
      (event.payload as { observation: { phase: string } }).observation.phase === 'HOLDOUT',
  );
  expect(adjusted).toBeGreaterThan(-1);
  expect(frozen).toBeGreaterThan(adjusted);
  expect(holdout).toBeGreaterThan(frozen);
}

/** The test form, with 5% off from 200.00. */
const bulkPrice = (input: ExperimentInput) =>
  targetCents(input) - (input.amountCents >= 20_000 ? (input.amountCents * 5) / 100 : 0);

const bulkModel = (threshold: number) => ({
  schemaVersion: 1,
  discountRules: [
    { id: 'tier', when: [{ field: 'membership', op: 'eq', value: 'gold' }], discountBps: 1_000 },
    { id: 'bulk', when: [{ field: 'amountCents', op: 'gte', value: threshold }], discountBps: 500 },
  ],
  surchargeRules: [{ id: 'dest', when: [{ field: 'region', op: 'eq', value: 'international' }], surchargeCents: 500 }],
  discountCapBps: null,
});

const stubborn = (threshold: number): Scripts => ({
  discovery: mapControls,
  experiment: ({ turn }) =>
    batch(
      'experiment',
      turn === 1
        ? [order(100), order(200), order(300, 'gold'), order(400, 'standard', 'international'), order(150, 'gold')]
        : [order(110 + turn), order(310 + turn, 'gold')],
    ),
  hypothesis: ({ rows }) => propose([bulkModel(threshold)], [rows[0]?.id ?? 'E1']),
  adversarial: ({ turn }) => batch('adversarial', [order(420 + turn), order(130 + turn, 'gold', 'international')]),
});

describe('first rule language', () => {
  it('freezes the adjusted model, says code made it, and then verifies it on unseen inputs', async () => {
    const target = tableTarget({ answer: bulkPrice });
    const { report } = await runHarness({ scripts: stubborn(25_000), createBrowser: target.create });
    expect(report.status).toBe('COMPLETE');
    expect(report.frozen?.model.discountRules[1]?.when).toEqual([{ field: 'amountCents', op: 'gte', value: 20_000 }]);
    expect(report.frozen?.trainingFit.matches).toBe(report.frozen?.trainingFit.total);
    expect(report.frozen?.challenged).toBe(false);
    expect(report.frozen?.statement).toContain('Code, not an agent, moved 1 number threshold');
    expect(report.frozen?.statement).toContain('was not challenged afterwards');
    expect(report.frozen?.statement.length).toBeLessThanOrEqual(300);
    // The agents' own candidate stays on record, unchanged; code's is a further one.
    expect(report.candidates).toHaveLength(2);
    expect(report.candidates.find((entry) => entry.candidateId === report.frozen?.candidateId)?.limitations).toEqual([]);
    expect(report.verification?.summary).toMatchObject({ accuracy: 1 });
    expectAdjustedBeforeVerification(report.events);
  });

  it('adds nothing when the agents already placed the boundary correctly', async () => {
    const target = tableTarget({ answer: bulkPrice });
    const { report } = await runHarness({ scripts: stubborn(20_000), createBrowser: target.create });
    expect(report.candidates).toHaveLength(1);
    expect(report.events.some((event) => event.type === 'warning' && event.payload.code === 'THRESHOLD_ADJUSTED')).toBe(
      false,
    );
  });
});

const domain = defineDomain({
  fields: [
    { key: 'pages', kind: 'integer', min: 4, max: 200, step: 4 },
    { key: 'bound', kind: 'flag' },
  ],
});
const volume = (threshold: number) => ({
  schemaVersion: 2,
  charges: [{ id: 'p', when: [], amountMinor: 7, perUnitOf: 'pages' }],
  adjustments: [{ id: 'v', when: [{ field: 'pages', op: 'gte', value: threshold }], bps: -1_000 }],
});
const truth = (() => {
  const parsed = parseQuoteModel(volume(100), domain);
  if (!parsed.ok) throw new Error('invalid test model');
  return parsed.model;
})();

function form(): (phase: ObservationPhase) => QuoteBrowser {
  return (phase) => ({
    inspect: () => Promise.resolve(),
    execute: (input: QuoteInput) =>
      Promise.resolve({
        id: randomUUID(),
        phase,
        input,
        durationMs: 1,
        timestamp: '2026-11-29T10:00:00.000Z',
        status: 'OK' as const,
        amount: predictMinor(truth, domain, input),
        errorCode: null,
      }),
    close: () => Promise.resolve(),
  });
}

const sheet = (pages: number, bound = false) => ({ pages, bound });

describe('general rule language', () => {
  const run = (threshold: number) =>
    runQuoteHarness(
      {
        experiment: ({ turn }) =>
          quoteBatch(
            'experiment',
            turn === 1 ? [sheet(40), sheet(100), sheet(160), sheet(80, true)] : [sheet(8 * turn), sheet(168 + 4 * turn)],
          ),
        hypothesis: (request) => quoteProposal(request, volume(threshold)),
        adversarial: ({ turn }) => quoteBatch('adversarial', [sheet(48 + 4 * turn, true), sheet(180 + 4 * turn)]),
      },
      { domain, labels: { pages: 'Pages', bound: 'Bound' }, createBrowser: form() },
    );

  it('freezes the adjusted model, notes it, and then verifies it on unseen inputs', async () => {
    const { report, events } = await run(140);
    expect(report.status).toBe('COMPLETE');
    expect(report.frozen?.model.adjustments[0]?.when).toEqual([{ field: 'pages', op: 'gte', value: 100 }]);
    expect(report.frozen?.matches).toBe(report.frozen?.total);
    expect(report.candidates).toHaveLength(2);
    expect(report.notes).toHaveLength(1);
    expect(report.notes[0]).toContain('Code, not an agent');
    expect(report.notes[0]?.length).toBeLessThanOrEqual(300);
    expectAdjustedBeforeVerification(events);
  });

  it('adds nothing when the agents already placed the boundary correctly', async () => {
    const { report } = await run(100);
    expect(report.candidates).toHaveLength(1);
    expect(report.notes).toEqual([]);
  });
});

describe('on screen', () => {
  it('marks only the model code made as made by code', async () => {
    const target = tableTarget({ answer: bulkPrice });
    const { report } = await runHarness({ scripts: stubborn(25_000), createBrowser: target.create });
    const shown = candidatesOf(report.events, null);
    expect(shown.filter((entry) => entry.adjustedByCode).map((entry) => entry.candidateId)).toEqual([
      report.frozen?.candidateId,
    ]);
    expect(shown.filter((entry) => !entry.adjustedByCode)).toHaveLength(1);
  });
});

/** Invented: a weekend bonus, a bulk discount from 270.00 and a cap on the three together. */
const hidden: ValidRuleModel = validModel({
  discountRules: [
    rule('g', [when.gold], 1_100),
    rule('w', [when.gold, when.weekend(true)], 900),
    rule('b', [when.amount('gte', 27_000)], 700),
  ],
  surchargeRules: [surcharge('i', [when.region('international')], 800)],
  discountCapBps: 2_200,
});

/** What a model might answer: a weekend rate that only suits capped orders, no cap, a wrong boundary. */
const mistaken = {
  schemaVersion: 1,
  discountRules: [
    { id: 'g', when: [{ field: 'membership', op: 'eq', value: 'gold' }], discountBps: 1_100 },
    {
      id: 'w',
      when: [{ field: 'membership', op: 'eq', value: 'gold' }, { field: 'weekend', op: 'eq', value: true }],
      discountBps: 400,
    },
    { id: 'b', when: [{ field: 'amountCents', op: 'gte', value: 40_000 }], discountBps: 700 },
  ],
  surchargeRules: [{ id: 'i', when: [{ field: 'region', op: 'eq', value: 'international' }], surchargeCents: 800 }],
  discountCapBps: null,
};

describe('a whole run whose agents miss a cap and misplace a boundary', () => {
  it('searches the boundary with real submissions, corrects the values, and then verifies exactly', async () => {
    const target = tableTarget({ answer: (i) => predictCents(hidden, i) });
    const { report } = await runHarness({
      scripts: {
        discovery: mapControls,
        experiment: ({ turn }) =>
          batch(
            'experiment',
            turn === 1
              ? [order(100), order(180), order(350), order(90, 'gold'), order(450, 'gold'), order(60, 'gold', 'domestic', true)]
              : [order(110 + turn, 'gold', 'domestic', true), order(400 + turn, 'gold', 'domestic', true), order(120 + turn, 'standard', 'international')],
          ),
        hypothesis: ({ rows }) => propose([mistaken], [rows[0]?.id ?? 'E1']),
        adversarial: ({ turn }) => batch('adversarial', [order(130 + turn, 'gold', 'international', true), order(420 + turn, 'standard', 'international')]),
      },
      createBrowser: target.create,
    });
    expect(report.status).toBe('COMPLETE');
    const frozen = report.frozen;
    if (!frozen) throw new Error('nothing frozen');
    expect(enumerateInputDomain().every((i) => predictCents(frozen.model, i) === predictCents(hidden, i))).toBe(true);
    expect(report.verification?.summary).toMatchObject({ accuracy: 1 });
    expect(frozen.statement).toContain('Code, not an agent, moved 1 threshold and changed 2 rate, surcharge or cap values');
    const warnings = report.events.flatMap((event) => (event.type === 'warning' ? [event.payload.code] : []));
    expect(warnings).toEqual(expect.arrayContaining(['BOUNDARY_SEARCH', 'THRESHOLD_ADJUSTED']));
    expect(report.attempts.training).toBeLessThanOrEqual(70);
    // Every search input is a training submission, made before anything was frozen.
    const searched = report.events.findIndex((e) => e.type === 'warning' && e.payload.code === 'BOUNDARY_SEARCH');
    expect(report.events.findIndex((e) => e.type === 'model_frozen')).toBeGreaterThan(searched);
    expectAdjustedBeforeVerification(report.events);
  });
});
