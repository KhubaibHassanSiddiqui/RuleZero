// Experiment execution and evidence (P2.3), against a scripted browser port.
import { describe, expect, it } from 'vitest';
import { AttemptBudget, ExperimentRun } from '../../src/server/application/experiment-run';
import { ExperimentRunner, type BatchReport } from '../../src/server/application/experiment-runner';
import { createExperimentTools } from '../../src/server/application/experiment-tools';
import type { FailureCode } from '../../src/server/domain/experiment/failures';
import { observationSchema, type ObservationPhase } from '../../src/server/domain/experiment/observation';
import { withBrowser } from '../../src/server/ports/browser';
import { input, model } from '../fakes/rule-models';
import { ScriptedBrowser, type Answer } from '../fakes/scripted-browser';

const live = () => new AbortController().signal;
const order = (dollars: number) => input({ amountCents: dollars * 100 });
const orders = (count: number, from = 1) => Array.from({ length: count }, (_, i) => order(from + i));

function setup(
  answer?: (dollars: number, call: number) => Answer,
  options: { phase?: ObservationPhase; run?: ExperimentRun } = {},
) {
  const phase = options.phase ?? 'TRAIN';
  const browser = new ScriptedBrowser(
    answer ? (row, call) => answer(row.amountCents / 100, call) : undefined,
    phase,
  );
  const run = options.run ?? new ExperimentRun();
  return { browser, run, runner: new ExperimentRunner({ run, browser, phase }) };
}

const batch = (runner: ExperimentRunner, inputs: unknown, signal = live()) =>
  runner.runBatch({ inputs, purpose: 'probe' }, signal);

function done(report: BatchReport) {
  if (report.status === 'REJECTED') throw new Error('rejected');
  return report;
}

const attempts = (run: ExperimentRun) => run.evidence.records().filter((record) => record.kind === 'ATTEMPT');

describe('validation before any side effect', () => {
  it.each([
    ['no inputs', [], 'purpose-ok', ['inputs.count']],
    ['thirteen inputs', orders(13), 'purpose-ok', ['inputs.count']],
    ['not a list', { amountCents: 100 }, 'purpose-ok', ['inputs.count']],
    ['an empty purpose', orders(1), '', ['purpose']],
    ['a long purpose', orders(1), 'x'.repeat(161), ['purpose']],
    ['one bad amount among good inputs', [order(1), { ...order(2), amountCents: 150 }], 'ok', ['inputs.1.amountCents']],
    ['a bad membership', [{ ...order(1), membership: 'SECRET-VALUE' }], 'ok', ['inputs.0.membership']],
    ['a missing field', [{ amountCents: 100 }], 'ok', ['inputs.0.membership', 'inputs.0.region', 'inputs.0.weekend']],
    ['an extra property', [{ ...order(1), 'SECRET-KEY': 'SECRET-VALUE' }], 'ok', ['inputs.0.unknown_key']],
    ['a string instead of an input', ['SECRET-VALUE'], 'ok', ['inputs.0.shape']],
  ])('rejects %s without submitting or counting anything', async (_label, inputs, purpose, reasons) => {
    const { browser, run, runner } = setup();
    const report = await runner.runBatch({ inputs, purpose }, live());
    expect(report).toMatchObject({ status: 'REJECTED', reasons });
    expect(browser.calls).toEqual([]);
    expect(run.budget.used).toBe(0);
    const [record] = run.evidence.records();
    expect(record).toMatchObject({ kind: 'REJECTED', reasons, durationMs: 0 });
    expect(report).toHaveProperty('rejectionId', record?.id);
    expect(JSON.stringify([report, run.evidence.records()])).not.toContain('SECRET');
  });
});

describe('batches', () => {
  it('runs twelve inputs one at a time and records each with a stable ID', async () => {
    const { browser, run, runner } = setup();
    const report = done(await batch(runner, orders(12)));
    expect(report).toMatchObject({ status: 'COMPLETED', stopReason: null, attemptsUsed: 12, attemptsRemaining: 58 });
    expect(browser.maxConcurrent).toBe(1);
    expect(browser.calls.map((call) => call.amountCents)).toEqual(orders(12).map((o) => o.amountCents));
    const ids = report.results.flatMap((result) => result.observationIds);
    expect(new Set(ids).size).toBe(12);
    for (const id of ids) expect(run.evidence.get(id)).toMatchObject({ kind: 'ATTEMPT', id, purpose: 'probe' });
    for (const observation of run.evidence.observations()) {
      expect(observationSchema.safeParse(observation).success).toBe(true);
    }
  });

  it('refuses a second batch while one is running', async () => {
    const { runner } = setup();
    const first = batch(runner, orders(2));
    await expect(batch(runner, orders(1))).rejects.toThrow('already running');
    await first;
  });

  it('answers a repeated training input from evidence, within and across batches', async () => {
    const { browser, run, runner } = setup();
    const first = done(await batch(runner, [order(5), order(5)]));
    // Key order does not change the fingerprint.
    const reordered = { weekend: false, region: 'domestic', membership: 'standard', amountCents: 500 };
    const second = done(await batch(runner, [reordered]));
    expect(browser.calls).toHaveLength(1);
    expect(run.budget.used).toBe(1);
    const id = first.results[0]?.observationIds[0];
    expect(first.results.map((r) => r.outcome)).toEqual(['OBSERVED', 'CACHED']);
    expect(second.results).toEqual([
      expect.objectContaining({ outcome: 'CACHED', actualCents: 500, observationIds: [id] }),
    ]);
    expect(attempts(run)).toHaveLength(1);
  });

  it('does not cache holdout or manual submissions', async () => {
    const { browser, runner } = setup(undefined, { phase: 'MANUAL' });
    await batch(runner, orders(1));
    await batch(runner, orders(1));
    expect(browser.calls).toHaveLength(2);
  });

  it('runs and records an intentional repeat separately', async () => {
    const { browser, run, runner } = setup();
    await batch(runner, orders(1));
    const report = done(await runner.repeat({ input: order(1), purpose: 'determinism check' }, live()));
    expect(report).toMatchObject({ status: 'COMPLETED', attemptsUsed: 1 });
    expect(browser.calls).toHaveLength(2);
    expect(attempts(run).map((record) => record.attempt)).toEqual(['FIRST', 'REPEAT']);
  });

  it('stops and reports nondeterminism when a repeat gives another price', async () => {
    const { browser, run, runner } = setup((dollars, call) => dollars * 100 + call);
    await batch(runner, orders(1));
    const report = done(await runner.repeat({ input: order(1), purpose: 'check' }, live()));
    expect(report).toMatchObject({ status: 'STOPPED', stopReason: 'TARGET_NONDETERMINISTIC' });
    expect(run.nondeterministic).toBe(true);
    // Both prices stay on record, and no session of this run submits again.
    expect(run.evidence.observations().map((o) => o.actualCents)).toEqual([101, 102]);
    const other = setup(undefined, { phase: 'HOLDOUT', run });
    expect(await batch(other.runner, orders(1, 9))).toMatchObject({
      status: 'STOPPED',
      stopReason: 'TARGET_NONDETERMINISTIC',
      attemptsUsed: 0,
    });
    expect(browser.calls).toHaveLength(2);
    expect(other.browser.calls).toEqual([]);
    expect(createExperimentTools(run, browser).evaluateCandidates([{ model: model({}), evidenceIds: [] }])).toEqual({
      ok: false,
      error: { code: 'TARGET_NONDETERMINISTIC' },
    });
  });

  it('detects nondeterminism between phases', async () => {
    const { run, runner } = setup();
    await batch(runner, orders(1));
    const manual = setup(() => 999, { phase: 'MANUAL', run });
    expect(await batch(manual.runner, orders(1))).toMatchObject({ stopReason: 'TARGET_NONDETERMINISTIC' });
  });
});

describe('retries and failures', () => {
  it.each(['TARGET_CALCULATION_FAILED', 'TARGET_TIMEOUT', 'BROWSER_CLOSED', 'TARGET_NAVIGATION_FAILED'] as const)(
    'retries %s once, counting and recording both attempts',
    async (code) => {
      const { browser, run, runner } = setup((dollars, call) => (call === 1 ? code : dollars * 100));
      const report = done(await batch(runner, orders(2)));
      expect(report).toMatchObject({ status: 'COMPLETED', attemptsUsed: 3 });
      expect(browser.calls).toHaveLength(3);
      expect(attempts(run).map((r) => [r.attempt, r.observation.status])).toEqual([
        ['FIRST', 'ERROR'],
        ['RETRY', 'OK'],
        ['FIRST', 'OK'],
      ]);
      expect(report.results[0]?.observationIds).toHaveLength(2);
    },
  );

  it.each(['TARGET_BLOCKED', 'TARGET_RATE_LIMITED', 'TARGET_UNSUPPORTED', 'LAUNCH_FAILED', 'DEADLINE_EXCEEDED'] as const)(
    'never retries %s, and stops the session',
    async (code) => {
      const { browser, run, runner } = setup(() => code);
      const report = done(await batch(runner, orders(3)));
      expect(report).toMatchObject({ status: 'STOPPED', stopReason: code, attemptsUsed: 1 });
      expect(report.results.map((r) => r.outcome)).toEqual(['FAILED', 'NOT_ATTEMPTED', 'NOT_ATTEMPTED']);
      expect(await batch(runner, orders(1, 9))).toMatchObject({ stopReason: code, attemptsUsed: 0 });
      expect(browser.calls).toHaveLength(1);
      expect(run.evidence.observations()[0]).toMatchObject({ status: 'ERROR', errorCode: code });
    },
  );

  it.each(['OUTPUT_PARSE_FAILED', 'OUTPUT_AMBIGUOUS'] as const)(
    'records %s without a retry and carries on',
    async (code) => {
      const { browser, runner } = setup((dollars) => (dollars === 1 ? code : dollars * 100));
      const report = done(await batch(runner, orders(2)));
      expect(report.status).toBe('COMPLETED');
      expect(report.results.map((r) => r.outcome)).toEqual(['FAILED', 'OBSERVED']);
      expect(browser.calls).toHaveLength(2);
    },
  );

  it('stops on a repeated timeout', async () => {
    const { browser, runner } = setup(() => 'TARGET_TIMEOUT');
    expect(await batch(runner, orders(5))).toMatchObject({ stopReason: 'TARGET_TIMEOUT', attemptsUsed: 2 });
    expect(browser.calls).toHaveLength(2);
  });

  it('retries only once when the error persists', async () => {
    const { browser, runner } = setup(() => 'TARGET_CALCULATION_FAILED');
    const report = done(await batch(runner, orders(2)));
    expect(report.status).toBe('COMPLETED');
    expect(browser.calls).toHaveLength(4);
  });

  it('attempts nothing once the signal is aborted, and reports cancellation or deadline', async () => {
    const controller = new AbortController();
    const first = setup((dollars, call) => {
      if (call === 2) controller.abort();
      return dollars * 100;
    });
    const report = done(await batch(first.runner, orders(4), controller.signal));
    expect(report).toMatchObject({ status: 'STOPPED', stopReason: 'CANCELLED', attemptsUsed: 2 });
    expect(first.browser.calls).toHaveLength(2);

    const expired = AbortSignal.timeout(0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = setup();
    expect(await batch(second.runner, orders(2), expired)).toMatchObject({
      stopReason: 'DEADLINE_EXCEEDED',
      attemptsUsed: 0,
    });
  });

  it('does not retry after cancellation', async () => {
    const controller = new AbortController();
    const { browser, runner } = setup(() => {
      controller.abort();
      return 'BROWSER_CLOSED';
    });
    await batch(runner, orders(1), controller.signal);
    expect(browser.calls).toHaveLength(1);
  });
});

describe('attempt limit', () => {
  it('keeps 30 attempts for holdout: exploration ends at 70, including failures', async () => {
    const { browser, run, runner } = setup((dollars) => (dollars % 2 ? 'OUTPUT_PARSE_FAILED' : dollars * 100));
    for (let batchIndex = 0; batchIndex < 5; batchIndex += 1) await batch(runner, orders(12, 1 + batchIndex * 12));
    const last = done(await batch(runner, orders(12, 61)));
    expect(last).toMatchObject({ status: 'STOPPED', stopReason: 'BUDGET_EXCEEDED', attemptsRemaining: 0 });
    expect(last.results.filter((r) => r.outcome === 'NOT_ATTEMPTED')).toHaveLength(2);
    expect(browser.calls).toHaveLength(70);
    expect(run.budget.remaining('MANUAL')).toBe(0);
    expect(run.budget.remaining('HOLDOUT')).toBe(30);
    const holdout = setup(undefined, { phase: 'HOLDOUT', run });
    for (let index = 0; index < 3; index += 1) await batch(holdout.runner, orders(12, 100 + index * 12));
    expect(holdout.browser.calls).toHaveLength(30);
    expect(run.budget.used).toBe(100);
  });

  it('does not retry past the limit', async () => {
    const run = new ExperimentRun({ budget: new AttemptBudget({ maxAttempts: 1, holdoutReserve: 0 }) });
    const { browser, runner } = setup(() => 'TARGET_CALCULATION_FAILED', { run });
    const report = done(await batch(runner, orders(2)));
    expect(report).toMatchObject({ status: 'STOPPED', stopReason: 'BUDGET_EXCEEDED' });
    expect(browser.calls).toHaveLength(1);
  });

  it.each([{ maxAttempts: 101 }, { maxAttempts: -1 }, { maxAttempts: 1.5 }, { maxAttempts: 5, holdoutReserve: 6 }])(
    'refuses the limits %j',
    (limits) => {
      expect(() => new AttemptBudget(limits)).toThrow(RangeError);
    },
  );
});

describe('immutable evidence', () => {
  it('cannot be edited through any returned value', async () => {
    const { run, runner } = setup();
    await batch(runner, orders(1));
    const [record] = attempts(run);
    if (!record) throw new Error('no record');
    expect(() => Object.assign(record.observation, { actualCents: 1 })).toThrow(TypeError);
    expect(() => Object.assign(record.observation.input, { amountCents: 1 })).toThrow(TypeError);
    expect(() => (run.evidence.records() as unknown[]).pop()).toThrow(TypeError);
    run.evidence.observations().length = 0;
    expect(run.evidence.observations()[0]).toMatchObject({ actualCents: 100 });
  });

  it('refuses a reused ID and an invalid observation, and copies what it stores', async () => {
    const { browser, run } = setup();
    const observation = await browser.execute(order(1));
    const mutable = structuredClone(observation);
    run.evidence.recordAttempt(mutable, 'FIRST', 'probe');
    Object.assign(mutable, { actualCents: 5 });
    expect(run.evidence.observations()[0]).toMatchObject({ actualCents: 100 });
    expect(() => run.evidence.recordAttempt(observation, 'REPEAT', 'probe')).toThrow('already recorded');
    expect(() => run.evidence.recordAttempt({ ...observation, id: 'nope' }, 'FIRST', 'probe')).toThrow();
  });

  it('rejects evidence a browser reports for another input or phase', async () => {
    const run = new ExperimentRun();
    const browser = new ScriptedBrowser(undefined, 'HOLDOUT');
    const runner = new ExperimentRunner({ run, browser, phase: 'TRAIN' });
    await expect(batch(runner, orders(1))).rejects.toThrow('another phase');
    expect(run.evidence.records()).toEqual([]);
  });
});

describe('agent-facing tools', () => {
  it('gates experiments on a mapping and scores against recorded evidence', async () => {
    const run = new ExperimentRun();
    const browser = new ScriptedBrowser((row) => row.amountCents);
    const tools = createExperimentTools(run, browser);
    expect(await tools.proposeBatch({ inputs: orders(2), purpose: 'x' }, live())).toEqual({
      ok: false,
      error: { code: 'NOT_CONFIGURED' },
    });
    expect(await tools.selectMapping({ amountCents: '#amount' })).toEqual({
      ok: false,
      error: { code: 'INVALID_MAPPING' },
    });
    expect(await tools.inspectUi(live())).toEqual({ ok: false, error: { code: 'TARGET_UNSUPPORTED' } });
    expect(tools.evaluateCandidates([{ model: model({}), evidenceIds: ['x'] }])).toEqual({
      ok: false,
      error: { code: 'INSUFFICIENT_EVIDENCE' },
    });

    const mapping = { amountCents: 'F1', membership: 'F2', region: 'F3', weekend: 'F4', actionId: 'A1', outputId: 'O1' };
    expect(await tools.selectMapping(mapping)).toMatchObject({ ok: true });
    await tools.proposeBatch({ inputs: orders(2), purpose: 'anchor' }, live());
    const ids = tools.trainingEvidence().map((o) => o.id);
    const ranking = tools.evaluateCandidates([{ model: model({}), evidenceIds: ids }]);
    expect(ranking).toMatchObject({ ok: true, value: { ranked: [{ score: { exactMatches: 2, total: 2 } }] } });
    expect(tools.unseenInputs()).toHaveLength(3_998);
    const many = Array.from({ length: 10 }, () => ({ model: model({}), evidenceIds: ids }));
    expect(tools.evaluateCandidates(many)).toEqual({ ok: false, error: { code: 'INVALID_INPUT' } });
  });
});

describe('session cleanup', () => {
  it('closes the browser after success and after failure', async () => {
    const ok = new ScriptedBrowser();
    await withBrowser(ok, () => Promise.resolve());
    const failing = new ScriptedBrowser();
    const failure: FailureCode = 'TARGET_BLOCKED';
    await expect(withBrowser(failing, () => Promise.reject(new Error(failure)))).rejects.toThrow(failure);
    expect([ok.closed, failing.closed]).toEqual([1, 1]);
  });
});
