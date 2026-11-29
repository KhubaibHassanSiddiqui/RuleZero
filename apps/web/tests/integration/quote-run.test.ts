// The general-language run over an invented print shop: real parsing, adapter, budgeted model,
// ledger scripts (emulated Redis), scoring and holdout; scripted replies and an in-memory form.
// This shows the loop's behaviour, not what any real model infers about any real application.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { QuoteBrowser } from '../../src/server/application/quote-run';
import type { ObservationPhase } from '../../src/server/domain/experiment/observation';
import { predictMinor, quoteFingerprint } from '../../src/server/domain/quote/quote';
import { defineDomain, parseQuoteModel, type QuoteInput } from '../../src/shared/contract/quote-model';
import { quoteBatch, quoteProposal, runQuoteHarness } from '../fakes/quote-harness';

const domain = defineDomain({
  fields: [
    { key: 'pages', kind: 'integer', min: 4, max: 200, step: 4 },
    { key: 'paper', kind: 'choice', values: ['plain', 'gloss', 'card'] },
    { key: 'bound', kind: 'flag' },
  ],
});
const labels = { pages: 'Pages', paper: 'Paper', bound: 'Bound' };

const naive = {
  schemaVersion: 2,
  charges: [
    { id: 'p', when: [], amountMinor: 7, perUnitOf: 'pages' },
    { id: 'c', when: [{ field: 'paper', op: 'eq', value: 'card' }], amountMinor: 3, perUnitOf: 'pages' },
  ],
  adjustments: [],
};
const truth = {
  ...naive,
  charges: [...naive.charges, { id: 'b', when: [{ field: 'bound', op: 'eq', value: true }], amountMinor: 450, perUnitOf: null }],
};
const priced = (() => {
  const parsed = parseQuoteModel(truth, domain);
  if (!parsed.ok) throw new Error('invalid test model');
  return parsed.model;
})();

function form(price: (input: QuoteInput, call: number) => number = (input) => predictMinor(priced, domain, input)) {
  const submitted: { phase: ObservationPhase; input: QuoteInput }[] = [];
  const closed: ObservationPhase[] = [];
  const createBrowser = (phase: ObservationPhase): QuoteBrowser => ({
    inspect: () => Promise.resolve(),
    execute(input) {
      submitted.push({ phase, input });
      return Promise.resolve({
        id: randomUUID(),
        phase,
        input,
        durationMs: 1,
        timestamp: '2026-11-29T10:00:00.000Z',
        status: 'OK' as const,
        amount: price(input, submitted.length),
        errorCode: null,
      });
    },
    close() {
      closed.push(phase);
      return Promise.resolve();
    },
  });
  return { submitted, closed, createBrowser };
}

const order = (pages: number, paper = 'plain', bound = false) => ({ pages, paper, bound });
const unbound = () => quoteBatch('experiment', [order(8), order(40), order(40, 'card'), order(80, 'gloss')]);

const scripts = {
  experiment: ({ turn }: { turn: number }) => (turn === 1 ? unbound() : quoteBatch('experiment', [order(60, 'card', true)])),
  hypothesis: (request: Parameters<typeof quoteProposal>[0]) =>
    quoteProposal(request, request.turn === 1 ? naive : truth),
  adversarial: ({ turn }: { turn: number }) =>
    quoteBatch('adversarial', turn === 1 ? [order(100, 'plain', true)] : [order(120, 'gloss', true), order(160, 'card')]),
};

describe('general-language run', () => {
  it('is refuted by a real counterexample, revises, freezes and verifies on unseen inputs', async () => {
    const shop = form();
    const { report, requests } = await runQuoteHarness(scripts, { domain, labels, createBrowser: shop.createBrowser });
    expect(report).toMatchObject({ status: 'COMPLETE', errorCode: null, rounds: 2 });
    expect(report.counterexamples).toMatchObject([{ round: 1, input: order(100, 'plain', true) }]);
    expect(report.challenges.map((entry) => entry.mismatches)).toEqual([1, 0]);
    expect(report.candidates).toHaveLength(2);
    expect(report.frozen?.matches).toBe(report.frozen?.total);
    expect(report.verification).toMatchObject({ attempted: 30, valid: 30, passed: 30, accuracy: 1, lowMatch: false });
    expect(requests.map((request) => request.role)).not.toContain('discovery');
    expect(report.evidence.filter((entry) => entry.attempt === 'REPEAT')).toHaveLength(3);

    // The holdout repeats no attempted input, and no agent was ever shown one of its inputs.
    const key = (entry: { input: QuoteInput }) => quoteFingerprint(domain, entry.input);
    const trained = new Set(shop.submitted.filter((entry) => entry.phase === 'TRAIN').map(key));
    const held = shop.submitted.filter((entry) => entry.phase === 'HOLDOUT').map(key);
    expect(new Set(held).size).toBe(30);
    expect(held.some((entry) => trained.has(entry))).toBe(false);
    expect(shop.closed).toEqual(['TRAIN', 'HOLDOUT']);
  });

  it('shows agents the input names and observations, and nothing about any pricing rule', async () => {
    const { requests } = await runQuoteHarness(scripts, { domain, labels, createBrowser: form().createBrowser });
    const first = requests[0];
    expect(first?.text).toContain('pages (Pages): whole number 4..200 in steps of 4');
    expect(first?.text).toContain('paper (Paper): "plain"|"gloss"|"card"');
    expect(first?.text).not.toContain('450');
    expect(first?.rows).toEqual([]);
  });

  it('stops before any model when a repeated input gets another price', async () => {
    const seen = new Set<string>();
    const shop = form((input) => {
      const again = seen.has(quoteFingerprint(domain, input));
      seen.add(quoteFingerprint(domain, input));
      return predictMinor(priced, domain, input) + (again ? 5 : 0);
    });
    const { report, requests } = await runQuoteHarness(scripts, { domain, labels, createBrowser: shop.createBrowser });
    expect(report).toMatchObject({ status: 'PARTIAL', errorCode: 'TARGET_NONDETERMINISTIC', frozen: null });
    expect(requests.map((request) => request.role)).toEqual(['experiment']);
    expect(shop.submitted.some((entry) => entry.phase === 'HOLDOUT')).toBe(false);
  });

  it('reports an imperfect model honestly, with its real holdout differences', async () => {
    const { report } = await runQuoteHarness(
      { ...scripts, hypothesis: (request) => quoteProposal(request, naive) },
      { domain, labels, createBrowser: form().createBrowser },
    );
    expect(report.frozen).toMatchObject({ matches: expect.any(Number) as number });
    expect(report.verification?.accuracy).toBeLessThan(1);
    expect(report.verification?.differences.length).toBeGreaterThan(0);
  });

  it('keeps the target-attempt limit and the holdout reserve', async () => {
    const shop = form();
    const { report } = await runQuoteHarness(scripts, {
      domain,
      labels,
      createBrowser: shop.createBrowser,
      limits: { maxTargetAttempts: 36 },
    });
    expect(shop.submitted.filter((entry) => entry.phase === 'TRAIN').length).toBeLessThanOrEqual(6);
    expect(report.evidence.length).toBeLessThanOrEqual(36);
  });

  it('sends no further submission once cancelled', async () => {
    const controller = new AbortController();
    const shop = form((input, call) => {
      if (call === 2) controller.abort();
      return predictMinor(priced, domain, input);
    });
    const { report } = await runQuoteHarness(scripts, {
      domain,
      labels,
      createBrowser: shop.createBrowser,
      signal: controller.signal,
    });
    expect(report).toMatchObject({ status: 'CANCELLED', verification: null });
    expect(shop.submitted).toHaveLength(2);
  });
});
