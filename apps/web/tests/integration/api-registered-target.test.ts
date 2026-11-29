// A registered application through the real API handlers, repository and ledger scripts (emulated
// Redis) with scripted replies and a stand-in form. The stand-in's prices are invented: they say
// nothing about the real application, which no test in this repository contacts.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { QuoteBrowser } from '../../src/server/application/quote-run';
import { REGISTERED_TARGETS, registeredUrl } from '../../src/server/config/registered-targets';
import { runEventSchema } from '../../src/shared/contract/events';
import { runExportSchema } from '../../src/shared/contract/export';
import type { QuoteInput } from '../../src/shared/contract/quote-model';
import { runSnapshotSchema } from '../../src/shared/contract/snapshot';
import { createApiHarness, signedIn } from '../fakes/api-harness';
import { quoteBatch, quoteProposal } from '../fakes/quote-harness';

const entry = REGISTERED_TARGETS[0];
if (!entry) throw new Error('no registered application');
const URL_ = registeredUrl(entry);
const DESTINATIONS = (entry.domain.fields[1] as { values: string[] }).values;

const invented = (input: QuoteInput) => 100 + 3 * Number(input['weight']) + (input['express'] === true ? 55 : 0);
const model = {
  schemaVersion: 2,
  charges: [
    { id: 'a', when: [], amountMinor: 100, perUnitOf: null },
    { id: 'b', when: [], amountMinor: 3, perUnitOf: 'weight' },
    { id: 'c', when: [{ field: 'express', op: 'eq', value: true }], amountMinor: 55, perUnitOf: null },
  ],
  adjustments: [],
};
const input = (weight: number, destination = 0, express = false) => ({
  weight,
  destination: DESTINATIONS[destination] ?? '',
  express,
});

function standIn() {
  const submitted: { phase: string; input: QuoteInput }[] = [];
  const quoteBrowser = () => (_entry: unknown, _hosted: boolean, phase: 'TRAIN' | 'HOLDOUT' | 'MANUAL'): QuoteBrowser => ({
    inspect: () => Promise.resolve(),
    execute(values) {
      submitted.push({ phase, input: values });
      return Promise.resolve({
        id: randomUUID(),
        phase,
        input: values,
        durationMs: 1,
        timestamp: new Date().toISOString(),
        status: 'OK' as const,
        amount: invented(values),
        errorCode: null,
      });
    },
    close: () => Promise.resolve(),
  });
  return { submitted, quoteBrowser: quoteBrowser() };
}

const scripts = {
  discovery: () => Promise.reject(new Error('no discovery call is made for a registered form')),
  experiment: () => quoteBatch('experiment', [input(2), input(20, 1), input(9, 2, true), input(33, 0, true)]),
  hypothesis: (request: Parameters<typeof quoteProposal>[0]) => quoteProposal(request, model),
  adversarial: () => quoteBatch('adversarial', [input(48, 1, true), input(1, 2)]),
};

async function completed() {
  const form = standIn();
  const harness = createApiHarness({ scripts, quoteBrowser: form.quoteBrowser });
  const client = await signedIn(harness);
  const id = await client.queued(URL_);
  const executed = await client.execute(id);
  return { form, harness, client, id, executed };
}

describe('a registered application through the API', () => {
  it('runs durably, with the same limits, and reads back what it stored', async () => {
    const { form, harness, client, id, executed } = await completed();
    expect(executed.status, executed.text).toBe(200);
    const snapshot = runSnapshotSchema.parse(executed.json);
    expect(snapshot).toMatchObject({
      status: 'COMPLETE',
      errorCode: null,
      targetUrl: URL_,
      verification: { attempted: 30, valid: 30, passed: 30, accuracy: 1 },
      usage: { calls: 3, costMicrousd: null },
    });
    expect(snapshot.verification?.coverage.minAmountCents).toBeNull();
    expect(snapshot.frozenModel?.schemaVersion).toBe(2);
    expect(snapshot.limitations.join(' ')).toContain('freshly loaded page');
    expect(snapshot.targetAttempts).toBe(form.submitted.length);
    expect(await harness.budget('targets_total')).toBe(form.submitted.length);
    expect(await harness.budget('calls_total')).toBe(3);

    const events: unknown[] = [];
    let after = 0;
    for (;;) {
      const page = await client.events(id, after);
      events.push(...(page.json['events'] as unknown[]));
      after = Number(page.json['nextAfter']);
      if (page.json['hasMore'] !== true) break;
    }
    const parsed = events.map((event) => runEventSchema.parse(event));
    expect(parsed).toHaveLength(snapshot.latestSeq);
    expect(parsed.map((event) => event.type)).toContain('model_frozen');

    const exported = await client.export(id);
    expect(exported.status, exported.text).toBe(200);
    const document = runExportSchema.parse(exported.json);
    expect(document.domain).toEqual(entry.domain);
    expect(document.reportAvailable).toBe(true);
    expect(document.observations).toHaveLength(form.submitted.length);
    expect(document.observations.filter((row) => row.attempt === 'REPEAT')).toHaveLength(3);
    expect(document.frozen?.modelHash).toBe(snapshot.modelHash);
    expect(document.calls.map((call) => call.role)).toEqual(['experiment', 'hypothesis', 'adversarial']);
  });

  it('compares a new input against the frozen model with one real submission and no model call', async () => {
    const { form, harness, client, id } = await completed();
    const before = form.submitted.length;
    const asked = harness.requests.length;
    const reply = await client.compare(id, input(37, 1, true));
    expect(reply.status, reply.text).toBe(200);
    expect(reply.json).toMatchObject({ actualCents: 266, predictedCents: 266, match: true, differenceCents: 0 });
    expect(form.submitted).toHaveLength(before + 1);
    expect(harness.requests).toHaveLength(asked);
    // LegacyMart's inputs, or illegal values, are refused for this application.
    for (const bad of [{ amountCents: 100, membership: 'gold', region: 'domestic', weekend: false }, input(51)]) {
      expect((await client.compare(id, bad)).status).toBe(400);
    }
    expect(form.submitted).toHaveLength(before + 1);
  });

  it('accepts only the exact registered address, and keeps runs private', async () => {
    const { harness, id } = await completed();
    const stranger = await signedIn(harness);
    expect((await stranger.snapshot(id)).status).toBe(404);
    expect((await stranger.export(id)).status).toBe(404);
    for (const url of [
      `${URL_}index.html`,
      URL_.slice(0, -1),
      `${URL_}?a=1`,
      `${entry.origin}/`,
      `${entry.origin}/another/`,
      'https://example.com/package_shipping/',
    ]) {
      expect((await stranger.create(url)).status, url).toBe(400);
    }
  });

  it('starts nothing while paused', async () => {
    const form = standIn();
    const harness = createApiHarness({ scripts, quoteBrowser: form.quoteBrowser, env: { RUNS_PAUSED: 'true' } });
    const client = await signedIn(harness);
    const id = await client.queued(URL_);
    expect((await client.execute(id)).status).toBe(503);
    expect(form.submitted).toHaveLength(0);
    expect(harness.requests).toHaveLength(0);
  });
});
