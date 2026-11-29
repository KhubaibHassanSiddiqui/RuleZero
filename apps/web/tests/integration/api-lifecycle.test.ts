// The whole HTTP lifecycle over the real handlers, orchestrator, repository and ledger Lua (on the
// emulation), with scripted model replies and an invented table target. Chromium and the real
// LegacyMart are covered by tests/browser/api-http.test.ts. This says nothing about Upstash.
import { readdirSync, readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApiHarness, signedIn, challengeUrl, FAKE_KEY, STORE_STUB, GATEWAY_COST_HEADER } from '../fakes/api-harness';
import { order } from '../fakes/scripted-agents';
import { targetCents } from '../fakes/table-browser';

const schemas = readdirSync('contracts')
  .filter((name) => name.endsWith('.schema.json'))
  .map((name) => z.looseObject({ $id: z.string() }).parse(JSON.parse(readFileSync(`contracts/${name}`, 'utf8'))));
const ajv = new Ajv2020({ allErrors: true, strict: false });
formats(ajv);
ajv.addSchema(schemas);

function expectContract(name: string, value: unknown) {
  const validate = ajv.getSchema(`https://rulezero.example/contracts/${name}.schema.json`);
  if (!validate) throw new Error(`missing schema ${name}`);
  expect(validate(value), JSON.stringify(validate.errors?.slice(0, 3))).toBe(true);
}

const eventsOf = (json: Record<string, unknown>) => json['events'] as { seq: number; type: string; payload: unknown }[];

async function completed() {
  const harness = createApiHarness();
  const client = await signedIn(harness);
  const token = `tok-secret-${'s'.repeat(40)}`;
  const id = await client.queued(challengeUrl(token));
  const executed = await client.execute(id);
  return { harness, client, id, executed, token };
}

describe('create, execute, read, compare and export', () => {
  it('runs a whole discovery and keeps every contract', async () => {
    const { harness, client, id, executed, token } = await completed();
    expect(executed.status, executed.text).toBe(200);
    expectContract('run-snapshot', executed.json);
    expect(executed.json).toMatchObject({
      runId: id,
      status: 'COMPLETE',
      errorCode: null,
      cancelRequested: false,
      targetUrl: 'http://localhost:3001/challenge/[redacted]',
      manualRemaining: 5,
      usage: { calls: 7, costMicrousd: null, costSource: 'unknown' },
      verification: { attempted: 30, valid: 30, passed: 30, accuracy: 1, sufficientEvidence: true },
    });
    expect(executed.json['targetAttempts']).toBe(harness.target.submitted.length);
    expect(executed.json['counterexampleCount']).toBe(2);
    expect((executed.json['usage'] as { totalTokens: number }).totalTokens).toBeGreaterThan(0);

    // A separate request reads the same state back.
    const again = await client.snapshot(id);
    expect(again.json).toEqual(executed.json);
    expect(again.headers.get('cache-control')).toBe('no-store');
    expect(again.headers.get('access-control-allow-origin')).toBeNull();

    // Events page by page: in order, with no gap and no repeat.
    const seqs: number[] = [];
    let after = 0;
    for (;;) {
      const page = await client.events(id, after);
      expect(page.status).toBe(200);
      const events = eventsOf(page.json);
      expect(events.length).toBeLessThanOrEqual(100);
      for (const event of events) expectContract('run-event', event);
      seqs.push(...events.map((event) => event.seq));
      after = Number(page.json['nextAfter']);
      if (page.json['hasMore'] !== true) break;
    }
    const latest = Number(executed.json['latestSeq']);
    expect(latest).toBeGreaterThan(50);
    expect(seqs).toEqual(Array.from({ length: latest }, (_, index) => index + 1));
    expect((await client.events(id, latest)).json).toEqual({ events: [], nextAfter: latest, hasMore: false });

    const exported = await client.export(id);
    expect(exported.status, exported.text).toBe(200);
    expect(exported.headers.get('content-disposition')).toBe(`attachment; filename="rulezero-run-${id}.json"`);
    expectContract('run-export', exported.json);
    expect(Buffer.byteLength(exported.text)).toBeLessThan(1_048_576);
    expect(exported.json).toMatchObject({
      exportVersion: 1,
      reportAvailable: true,
      limits: { modelCalls: 12, reportedTokens: 40_000, targetAttempts: 100, manualComparisons: 5 },
      verification: { planned: 30, missing: 0, differences: [], lowMatch: false },
    });
    expect((exported.json['revisions'] as unknown[]).length).toBe(1);
    expect((exported.json['counterexamples'] as unknown[]).length).toBe(2);
    expect((exported.json['observations'] as unknown[]).length).toBe(harness.target.submitted.length);
    expect((exported.json['calls'] as unknown[]).length).toBe(7);
    expect((exported.json['frozen'] as { modelHash: string }).modelHash).toBe(executed.json['modelHash']);

    // No token, secret or gateway cost leaves by any route or log, or is stored where a route reads.
    const outputs = [executed.text, again.text, exported.text, (await client.events(id)).text, harness.logs.join('\n')];
    for (const output of outputs) {
      for (const secret of [token, FAKE_KEY, STORE_STUB, GATEWAY_COST_HEADER, '4242', client.cookie ?? '']) {
        expect(output).not.toContain(secret);
      }
    }
    for (const output of outputs) expect(output).not.toMatch(/"costMicrousd":\s*\d/);
    const stored = await harness.stored();
    const holding = (needle: string) => [...stored].filter(([, value]) => value.includes(needle)).map(([key]) => key);
    // The link is stored once, in the run's private record, and nowhere else.
    expect(holding(token)).toEqual([`${harness.prefix}doc:${id}`]);
    for (const secret of [FAKE_KEY, STORE_STUB]) expect(holding(secret)).toEqual([]);
    // The gateway's cost figure is kept only with the ledger's calls (owner decision).
    expect(holding('4242')).toEqual([`${harness.prefix}calls:${id}`]);
    expect(harness.requests.map((request) => request.text).join('\n')).not.toContain(token);
  });

  it('charges the ledger for what was used and frees the global lock', async () => {
    const { harness } = await completed();
    expect(await harness.budget('calls_total')).toBe(7);
    expect(await harness.budget('calls_development')).toBe(7);
    expect(await harness.budget('targets_total')).toBe(harness.target.submitted.length);
    expect(await harness.redis.exists(`${harness.prefix}active`)).toBe(0);
    // Budget and fence outlive every run; run data expires.
    expect(await harness.redis.ttl(`${harness.prefix}budget`)).toBe(-1);
    expect(await harness.redis.ttl(`${harness.prefix}fence`)).toBe(-1);
    for (const [key] of await harness.stored()) {
      if (/:(budget|fence)$/.test(key)) continue;
      const ttl = await harness.redis.ttl(key);
      expect(ttl, key).toBeGreaterThan(0);
      expect(ttl, key).toBeLessThanOrEqual(86_400);
    }
  });

  it('answers a repeated execute with the stored result and starts nothing', async () => {
    const { harness, client, id, executed } = await completed();
    const calls = harness.requests.length;
    const submitted = harness.target.submitted.length;
    const again = await client.execute(id);
    expect(again.status).toBe(200);
    expect(again.json).toEqual(executed.json);
    expect([harness.requests.length, harness.target.submitted.length]).toEqual([calls, submitted]);
    expect((await client.cancel(id)).json).toEqual({ status: 'COMPLETE' });
    expect((await client.snapshot(id)).json).toEqual(executed.json);
  });

  it('compares manually without a model call and without touching the verified result', async () => {
    const { harness, client, id, executed } = await completed();
    const calls = harness.requests.length;
    const budgetCalls = await harness.budget('calls_total');
    const input = order(223, 'gold', 'international', true);
    const compared = await client.compare(id, input);
    expect(compared.status, compared.text).toBe(200);
    expect(compared.json).toMatchObject({
      actualCents: targetCents(input as never),
      predictedCents: targetCents(input as never),
      differenceCents: 0,
      match: true,
    });
    expect(Object.keys(compared.json).sort()).toEqual(
      ['actualCents', 'differenceCents', 'match', 'observationId', 'predictedCents'],
    );
    expect(harness.target.opened.at(-1)).toBe('MANUAL');
    expect(harness.target.closed).toHaveLength(harness.target.opened.length);
    expect(harness.requests.length).toBe(calls);
    expect(await harness.budget('calls_total')).toBe(budgetCalls);

    for (let index = 0; index < 4; index += 1) expect((await client.compare(id, input)).status).toBe(200);
    const sixth = await client.compare(id, input);
    expect(sixth.status).toBe(429);
    expect(sixth.json).toMatchObject({ error: { code: 'BUDGET_EXCEEDED', retryable: false } });
    expect(sixth.text).not.toMatch(/\d{2,}[^-]*remaining/i);
    expect(await harness.budget('targets_manual')).toBe(5);

    const after = await client.snapshot(id);
    expect(after.json).toMatchObject({ manualRemaining: 0 });
    for (const key of ['status', 'modelHash', 'frozenModel', 'verification', 'latestSeq', 'targetAttempts']) {
      expect(after.json[key], key).toEqual(executed.json[key]);
    }
    const exported = await client.export(id);
    expectContract('run-export', exported.json);
    expect((exported.json['manualComparisons'] as unknown[]).length).toBe(5);
    expect(exported.json['verification']).toMatchObject({ summary: executed.json['verification'] });
  });

  it('refuses a comparison while another execution holds the browser lock', async () => {
    const { harness, client, id } = await completed();
    await harness.redis.set(`${harness.prefix}active`, 'someone-else', 'PX', 60_000);
    const refused = await client.compare(id, order(10));
    expect(refused.status).toBe(409);
    expect(refused.json).toMatchObject({ error: { code: 'BUSY' } });
    expect((await client.snapshot(id)).json).toMatchObject({ manualRemaining: 5 });
  });

  it('reports an unavailable target, using one comparison and keeping the evidence', async () => {
    let expired = false;
    const { tableTarget, SNAPSHOT } = await import('../fakes/table-browser');
    const target = tableTarget({
      snapshot: () => (expired ? { ...SNAPSHOT, actions: [{ id: 'A1', label: 'Gone' }] } : SNAPSHOT),
    });
    const harness = createApiHarness({ target });
    const client = await signedIn(harness);
    const id = await client.queued();
    const executed = await client.execute(id);
    expired = true;
    const refused = await client.compare(id, order(10));
    expect(refused.status).toBe(502);
    expect(refused.json).toMatchObject({
      error: { code: 'TARGET_UNSUPPORTED', message: 'The challenge is not available. Its link may have expired.' },
    });
    expect((await client.snapshot(id)).json).toMatchObject({ manualRemaining: 4, modelHash: executed.json['modelHash'] });
    expect((await client.export(id)).status).toBe(200);
    expect(await harness.redis.exists(`${harness.prefix}active`)).toBe(0);
  });
});

describe('selected repeats in a stored run', () => {
  it('stores each repeat as its own attempt, and charges it to the run and the contest', async () => {
    const { harness, client, id, executed } = await completed();
    const exported = await client.export(id);
    expectContract('run-export', exported.json);
    const rows = exported.json['observations'] as {
      attempt: string;
      observation: { id: string; phase: string; actualCents: number; input: unknown };
    }[];
    const repeats = rows.filter((row) => row.attempt === 'REPEAT');
    expect(repeats).toHaveLength(3);
    for (const repeat of repeats) {
      expect(repeat.observation.phase).toBe('TRAIN');
      const earlier = rows.filter(
        (row) => row.attempt === 'FIRST' && JSON.stringify(row.observation.input) === JSON.stringify(repeat.observation.input),
      );
      expect(earlier).toHaveLength(1);
      expect(earlier[0]?.observation.id).not.toBe(repeat.observation.id);
      expect(earlier[0]?.observation.actualCents).toBe(repeat.observation.actualCents);
    }
    expect(rows).toHaveLength(harness.target.submitted.length);
    expect(executed.json['targetAttempts']).toBe(rows.length);
    expect(await harness.budget('targets_total')).toBe(rows.length);
  });
});
