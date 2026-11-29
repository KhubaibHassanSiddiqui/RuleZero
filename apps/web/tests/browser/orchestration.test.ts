// The whole deterministic run against a test-owned target, through its visible UI in real
// Chromium. Model replies are scripted; the browser, the observed prices, the evaluator, the
// ledger scripts (emulated Redis), the freeze and the holdout are the real ones. This is offline
// evidence only and says nothing about how a real model behaves (G2).
import { pricingInput } from '../../src/shared/contract/any-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inputFingerprint } from '../../src/server/domain/pricing/experiment-input';
import { predictCents } from '../../src/server/domain/pricing/evaluate';
import { parseRuleModel } from '../../src/server/domain/pricing/rule-model';
import { PlaywrightBrowser } from '../../src/server/infrastructure/browser/playwright-browser';
import { FORM_ID, startFakeForm, type FakeForm } from '../fakes/fake-form';
import { falsifyAndRevise, runHarness, ruleModel } from '../fakes/scripted-agents';

let form: FakeForm;

beforeAll(async () => {
  form = await startFakeForm();
});
afterAll(() => form.close());

describe('falsify and revise on a real UI', () => {
  it('refutes a wrong first model with a real observation, revises it and verifies it independently', async () => {
    form.reset();
    const sessions: { phase: string; session: PlaywrightBrowser }[] = [];
    const { report, requests, ledger } = await runHarness({
      scripts: falsifyAndRevise,
      createBrowser: (phase) => {
        const session = new PlaywrightBrowser({ target: form.target(), phase });
        sessions.push({ phase, session });
        return session;
      },
    });

    expect(report).toMatchObject({ status: 'COMPLETE', errorCode: null, inferenceStop: null, rounds: 2 });

    // The first model fitted everything observed at that point, and was wrong.
    const [first] = report.rankings;
    expect(first?.order[0]).toMatchObject({ matches: 5, total: 5 });
    const wrong = report.candidates.find((entry) => entry.candidateId === first?.order[0]?.candidateId);
    expect(wrong?.model.surchargeRules).toEqual([]);

    // The challenge produced real mismatches: the target's price, not a scripted one.
    expect(report.challenges.map((entry) => entry.outcome)).toEqual(['COUNTEREXAMPLE', 'NO_COUNTEREXAMPLE']);
    expect(report.counterexamples).toHaveLength(2);
    for (const found of report.counterexamples) {
      expect(found.candidateId).toBe(wrong?.candidateId);
      expect(found.actualCents - found.predictedCents).toBe(500);
      expect(form.submitted).toContain(found.input.amountCents / 100);
    }

    // They reached the next hypothesis request, which is the only place the surcharge can come from.
    const hypotheses = requests.filter((request) => request.role === 'hypothesis');
    expect(hypotheses[0]?.counterexamples).toEqual([]);
    expect(hypotheses[1]?.counterexamples.length).toBeGreaterThanOrEqual(2);

    // The revision fits all the same evidence better than what it replaced.
    expect(report.revisions).toHaveLength(1);
    const [revision] = report.revisions;
    expect(revision?.fitBefore.matches).toBeLessThan(revision?.fitBefore.total ?? 0);
    expect(revision?.fitAfter.matches).toBe(revision?.fitAfter.total);
    expect(report.frozen?.modelHash).not.toBe(wrong?.modelHash);
    expect(report.frozen).toMatchObject({ challenged: true });
    expect(report.frozen?.statement).toContain('not proof');
    expect(report.frozen?.model).toEqual(ruleModel(1_000, 500));

    // Independent holdout in a separate browser session.
    const verification = report.verification;
    expect(verification?.summary).toMatchObject({ attempted: 30, valid: 30, passed: 30, failed: 0, accuracy: 1 });
    expect(verification?.summary.sufficientEvidence).toBe(true);
    expect(verification).toMatchObject({ planned: 30, missing: 0, submissions: 30, lowMatch: false });
    expect(sessions.map((entry) => entry.phase)).toEqual(['TRAIN', 'HOLDOUT']);
    for (const { session } of sessions) {
      expect(session.diagnostics()).toMatchObject({ launches: 1, browserOpen: false, pagesOpen: 0 });
    }

    // Holdout never repeats a training input.
    const observations = report.events.flatMap((event) =>
      event.type === 'experiment_result' ? [event.payload.observation] : [],
    );
    const trained = new Set(
      observations.filter((o) => o.phase === 'TRAIN').map((o) => inputFingerprint(pricingInput(o.input))),
    );
    const held = observations.filter((o) => o.phase === 'HOLDOUT');
    expect(held).toHaveLength(30);
    expect(held.filter((o) => trained.has(inputFingerprint(pricingInput(o.input))))).toEqual([]);
    // The holdout prices really came from the target and match the frozen model's own arithmetic.
    const parsed = parseRuleModel(report.frozen?.model);
    if (!parsed.ok) throw new Error('invalid frozen model');
    expect(held.every((o) => o.status === 'OK' && predictCents(parsed.model, pricingInput(o.input)) === o.actualCents)).toBe(true);
    expect(form.submitted).toHaveLength(report.attempts.total);
    expect(report.attempts.total).toBe(report.attempts.training + 30);

    // Every model call went through the ledger, and no request held an address or holdout data.
    expect(requests).toHaveLength(report.dispatches.length);
    expect(ledger.usedCalls).toBe(report.dispatches.length);
    expect(ledger.tokens).toBe(report.tokensCharged);
    expect(report.dispatches.length).toBeLessThanOrEqual(12);
    const sent = JSON.stringify(requests.map((request) => request.params));
    for (const forbidden of [FORM_ID, form.origin, 'localhost', '/estimates', '<html', 'test-seed', 'HOLDOUT']) {
      expect(sent).not.toContain(forbidden);
    }
    expect(JSON.stringify(report)).not.toContain(FORM_ID);
    // Sizes of the real requests this run built; token figures are estimates, not measurements.
    const bytes = report.dispatches.map((entry) => entry.requestBytes);
    process.stdout.write(`request bytes: ${bytes.join(', ')}; largest ${Math.max(...bytes)}
`);
    process.stdout.write(
      `offline loop: ${report.dispatches.length} scripted calls, ${report.attempts.training} training attempts, ` +
        `${report.counterexamples.length} counterexamples, ${report.elapsedMs} ms\n`,
    );
  }, 150_000);
});
