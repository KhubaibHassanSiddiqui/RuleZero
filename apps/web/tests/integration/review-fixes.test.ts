// Regressions for the second review: a refused charge keeps the report, a refusal by a target is
// never forgotten, a registered application's records say what happened, and judges who share one
// network are not held back. Scripted replies, invented prices; no test contacts a real application.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { QuoteBrowser } from '../../src/server/application/quote-run';
import { REGISTERED_TARGETS, registeredUrl } from '../../src/server/config/registered-targets';
import { BrowserFailure } from '../../src/server/domain/experiment/failures';
import type { ObservationPhase } from '../../src/server/domain/experiment/observation';
import { RegisteredFormBrowser } from '../../src/server/infrastructure/browser/registered-form-browser';
import { registeredTargetRef } from '../../src/server/config/registered-targets';
import { runExportSchema } from '../../src/shared/contract/export';
import { defineDomain, type QuoteInput } from '../../src/shared/contract/quote-model';
import { runSnapshotSchema } from '../../src/shared/contract/snapshot';
import { challengeUrl, createApiHarness, createClient, signedIn } from '../fakes/api-harness';
import { quoteBatch, quoteProposal, runQuoteHarness } from '../fakes/quote-harness';
import { batch, mapControls, order, propose, runHarness } from '../fakes/scripted-agents';
import { tableTarget, targetCents } from '../fakes/table-browser';

const domain = defineDomain({
  fields: [
    { key: 'pages', kind: 'integer', min: 4, max: 200, step: 4 },
    { key: 'bound', kind: 'flag' },
  ],
});
const labels = { pages: 'Pages', bound: 'Bound' };
const flat = { schemaVersion: 2, charges: [{ id: 'p', when: [], amountMinor: 7, perUnitOf: 'pages' }], adjustments: [] };
const sheet = (pages: number) => ({ pages, bound: false });
const scripts = {
  experiment: () => quoteBatch('experiment', [sheet(8), sheet(40), sheet(80)]),
  hypothesis: (request: Parameters<typeof quoteProposal>[0]) => quoteProposal(request, flat),
  adversarial: () => quoteBatch('adversarial', [sheet(100), sheet(120)]),
};

type Behaviour = (input: QuoteInput, phase: ObservationPhase, call: number) => 'ok' | 'blocked' | 'refused';

function form(behaviour: Behaviour) {
  const submitted: ObservationPhase[] = [];
  const createBrowser = (phase: ObservationPhase): QuoteBrowser => ({
    inspect: () => Promise.resolve(),
    execute(input) {
      const what = behaviour(input, phase, submitted.length + 1);
      if (what === 'refused') return Promise.reject(new BrowserFailure('DEADLINE_EXCEEDED', 'target-budget'));
      submitted.push(phase);
      const base = { id: randomUUID(), phase, input, durationMs: 1, timestamp: '2026-11-30T00:00:00.000Z' };
      return Promise.resolve(
        what === 'blocked'
          ? { ...base, status: 'ERROR' as const, amount: null, errorCode: 'TARGET_BLOCKED' as const }
          : { ...base, status: 'OK' as const, amount: 7 * Number(input['pages']), errorCode: null },
      );
    },
    close: () => Promise.resolve(),
  });
  return { submitted, createBrowser };
}

describe('the general run loop', () => {
  it('ends with its evidence and report when a charge is refused during verification', async () => {
    const target = form((_input, phase, call) => (phase === 'HOLDOUT' && call > 20 ? 'refused' : 'ok'));
    const { report } = await runQuoteHarness(scripts, { domain, labels, createBrowser: target.createBrowser });
    expect(report).toMatchObject({ status: 'PARTIAL', errorCode: 'DEADLINE_EXCEEDED' });
    expect(report.frozen).not.toBeNull();
    expect(report.verification?.valid).toBeGreaterThan(0);
    expect(report.verification?.valid).toBeLessThan(20);
    expect(report.dispatches.length).toBeGreaterThan(0);
  });

  it('ends with a report when a charge is refused during training', async () => {
    const target = form((_input, _phase, call) => (call > 2 ? 'refused' : 'ok'));
    const { report } = await runQuoteHarness(scripts, { domain, labels, createBrowser: target.createBrowser });
    expect(report.status).toBe('PARTIAL');
    expect(report.errorCode).toBe('DEADLINE_EXCEEDED');
    expect(report.evidence).toHaveLength(2);
  });

  it('asks a target that blocked it nothing further, and spends no further model call', async () => {
    const target = form((input, phase) => (phase === 'TRAIN' && Number(input['pages']) >= 100 ? 'blocked' : 'ok'));
    const { report } = await runQuoteHarness(scripts, { domain, labels, createBrowser: target.createBrowser });
    expect(report).toMatchObject({ status: 'PARTIAL', errorCode: 'TARGET_BLOCKED', verification: null });
    expect(target.submitted).not.toContain('HOLDOUT');
    expect(report.dispatches.map((entry) => entry.role)).toEqual(['experiment', 'hypothesis', 'adversarial']);
  });
});

describe('a refusal met by the threshold search', () => {
  it('replaces an earlier stop reason, so verification does not approach the target', async () => {
    let searching = false;
    const price = (input: Parameters<typeof targetCents>[0]) =>
      targetCents(input) - (input.amountCents >= 20_000 ? (input.amountCents * 5) / 100 : 0);
    const target = tableTarget({ answer: (input) => (searching ? 'TARGET_BLOCKED' : price(input)) });
    const guess = {
      schemaVersion: 1,
      discountRules: [
        { id: 'bulk', when: [{ field: 'amountCents', op: 'gte', value: 40_000 }], discountBps: 500 },
      ],
      surchargeRules: [],
      discountCapBps: null,
    };
    const { report } = await runHarness({
      scripts: {
        discovery: mapControls,
        experiment: () => batch('experiment', [order(100), order(180), order(450)]),
        // The second round's reply is unusable, so inference stops for that reason first.
        hypothesis: ({ rows, turn }) => {
          if (turn === 1) return propose([guess], [rows[0]?.id ?? 'E1']);
          searching = true;
          return 'not a decision';
        },
        adversarial: () => batch('adversarial', [order(250), order(300)]),
      },
      createBrowser: target.create,
    });
    expect(report).toMatchObject({ status: 'PARTIAL', errorCode: 'TARGET_BLOCKED', verification: null });
    expect(target.opened).not.toContain('HOLDOUT');
  });
});

const entry = REGISTERED_TARGETS[0];
if (!entry) throw new Error('no registered application');
const destination = (entry.domain.fields[1] as { values: string[] }).values[0] ?? '';
const parcel = (weight: number, express = false) => ({ weight, destination, express });
const invented = (input: QuoteInput) => 100 + 3 * Number(input['weight']);
const parcelScripts = (model: unknown) => ({
  discovery: () => Promise.reject(new Error('no discovery call is made')),
  experiment: () => quoteBatch('experiment', [parcel(2), parcel(20), parcel(33, true)]),
  hypothesis: (request: Parameters<typeof quoteProposal>[0]) => quoteProposal(request, model),
  adversarial: () => quoteBatch('adversarial', [parcel(48), parcel(7)]),
});
const exact = {
  schemaVersion: 2,
  charges: [
    { id: 'a', when: [], amountMinor: 100, perUnitOf: null },
    { id: 'b', when: [], amountMinor: 3, perUnitOf: 'weight' },
  ],
  adjustments: [],
};
const parcelBrowser = () => (_entry: unknown, _hosted: boolean, phase: ObservationPhase): QuoteBrowser => ({
  inspect: () => Promise.resolve(),
  execute: (input) =>
    Promise.resolve({
      id: randomUUID(), phase, input, durationMs: 1, timestamp: new Date().toISOString(),
      status: 'OK' as const, amount: invented(input), errorCode: null,
    }),
  close: () => Promise.resolve(),
});

async function run(model: unknown, env: Record<string, string> = {}) {
  const harness = createApiHarness({ scripts: parcelScripts(model), quoteBrowser: parcelBrowser(), env });
  const client = await signedIn(harness);
  const id = await client.queued(registeredUrl(entry as NonNullable<typeof entry>));
  const queued = runSnapshotSchema.parse((await client.snapshot(id)).json);
  const executed = await client.execute(id);
  if (executed.status !== 200) throw new Error(`execute: ${executed.status} ${executed.text}`);
  const snapshot = runSnapshotSchema.parse(executed.json);
  const document = runExportSchema.parse((await client.export(id)).json);
  return { queued, snapshot, document };
}

describe('what a registered application’s records say', () => {
  it('never shows the other form’s limitation, even before it runs', async () => {
    const { queued, snapshot } = await run(exact);
    for (const text of [queued.limitations.join(' '), snapshot.limitations.join(' ')]) {
      expect(text).toContain('Reload before every calculation');
      expect(text).not.toContain('Only one synthetic pricing form');
    }
  });

  it('exports each challenge against the model it was aimed at', async () => {
    const { document } = await run(exact);
    expect(document.challenges.length).toBeGreaterThan(0);
    expect(document.challenges.every((c) => c.candidateId === document.frozen?.candidateId)).toBe(true);
    expect(document.frozen?.challenged).toBe(true);
  });

  it('says when a model matched badly', async () => {
    const poor = { ...exact, charges: [{ id: 'a', when: [], amountMinor: 1, perUnitOf: null }] };
    const { snapshot, document } = await run(poor);
    expect(document.frozen?.statement).toContain('Best available model');
    expect(snapshot.limitations.join(' ')).toContain('Low match');
  });

  it('does not call a model code corrected a challenged one', async () => {
    const misplaced = {
      ...exact,
      adjustments: [{ id: 'v', when: [{ field: 'weight', op: 'gte', value: 45 }], bps: 1_000 }],
    };
    const priced = (input: QuoteInput) => {
      const base = invented(input);
      return Number(input['weight']) >= 20 ? Math.round(base * 1.1) : base;
    };
    const harness = createApiHarness({
      scripts: parcelScripts(misplaced),
      quoteBrowser: (_e: unknown, _h: boolean, phase: ObservationPhase) => ({
        ...parcelBrowser()(_e, _h, phase),
        execute: (input: QuoteInput) =>
          Promise.resolve({
            id: randomUUID(), phase, input, durationMs: 1, timestamp: new Date().toISOString(),
            status: 'OK' as const, amount: priced(input), errorCode: null,
          }),
      }),
    });
    const client = await signedIn(harness);
    const id = await client.queued(registeredUrl(entry));
    const snapshot = runSnapshotSchema.parse((await client.execute(id)).json);
    const document = runExportSchema.parse((await client.export(id)).json);
    expect(document.frozen?.statement).toContain('Code, not an agent');
    expect(document.frozen?.challenged).toBe(false);
    expect(snapshot.limitations.join(' ')).toContain('Code, not an agent');
  });
});

describe('the registered application’s browser', () => {
  const browser = (launch: () => Promise<never>) =>
    new RegisteredFormBrowser({ entry, ref: registeredTargetRef(entry, false), phase: 'TRAIN', launch, abortGraceMs: 20 });

  it('closes a browser whose launch finishes after the session was aborted', async () => {
    let closed = 0;
    let finish: () => void = () => undefined;
    const late = new Promise<never>((resolve) => {
      finish = () => {
        resolve({ close: () => Promise.resolve(void (closed += 1)), isConnected: () => true } as never);
      };
    });
    const controller = new AbortController();
    const inspected = browser(() => late).inspect(controller.signal);
    controller.abort();
    await expect(inspected).rejects.toBeInstanceOf(BrowserFailure);
    finish();
    await new Promise((done) => setTimeout(done, 20));
    expect(closed).toBe(1);
  });

  it('gives up on an operation that never notices an abort', async () => {
    const controller = new AbortController();
    const inspected = browser(() => new Promise<never>(() => undefined)).inspect(controller.signal);
    controller.abort();
    await expect(inspected).rejects.toBeInstanceOf(BrowserFailure);
  });
});

describe('judges who share one network', () => {
  it('may create challenges and runs without a per-address limit', async () => {
    const WEB = 'https://rulezero.example';
    const SHOP = 'https://legacymart.example';
    const harness = createApiHarness({
      env: { VERCEL_ENV: 'production', APP_ORIGIN: WEB, TARGET_PUBLIC_ORIGIN: SHOP },
      fetch: () =>
        Promise.resolve(
          Response.json(
            { challengeUrl: challengeUrl(undefined, SHOP), expiresAt: new Date(Date.now() + 86_400_000).toISOString() },
            { status: 201 },
          ),
        ),
    });
    const statuses: number[] = [];
    for (let index = 0; index < 15; index += 1) {
      const judge = createClient((request) => {
        request.headers.set('x-real-ip', '203.0.113.7');
        return harness.handle(request);
      }, WEB);
      await judge.start();
      statuses.push((await judge.call('POST', '/api/challenges')).status, (await judge.create(challengeUrl(undefined, SHOP))).status);
    }
    expect(statuses.filter((status) => status === 429)).toEqual([]);
    expect(await harness.redis.keys(`${harness.prefix}rl:ip-*`)).toEqual([]);
  });
});
