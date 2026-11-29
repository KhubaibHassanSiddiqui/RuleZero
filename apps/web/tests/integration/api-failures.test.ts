// Every guard before a paid dispatch or a target submission, and every durable write that can fail.
// After a refusal or a failed write, nothing paid is sent and nothing more is submitted.
import { describe, expect, it } from 'vitest';
import {
  APPEND_SCRIPT,
  CHARGE_TARGET_SCRIPT,
  CONTROL_SCRIPT,
  FINALIZE_EXECUTION_SCRIPT,
} from '../../src/server/infrastructure/redis/run-repository-scripts';
import { RESERVE_CALL_SCRIPT, SETTLE_CALL_SCRIPT } from '../../src/server/infrastructure/redis/run-ledger-scripts';
import type { ScriptRunner } from '../../src/server/ports/script-runner';
import { CAPS, createApiHarness, signedIn, type ApiHarness, type ApiHarnessOptions } from '../fakes/api-harness';
import { falsifyAndRevise } from '../fakes/scripted-agents';

async function queuedRun(options: ApiHarnessOptions = {}) {
  const harness = createApiHarness(options);
  const client = await signedIn(harness);
  const id = await client.queued();
  return { harness, client, id };
}

async function expectRefusedQueued(
  run: Awaited<ReturnType<typeof queuedRun>>,
  status: number,
  code: string,
): Promise<void> {
  const reply = await run.client.execute(run.id);
  expect(reply.status, reply.text).toBe(status);
  expect(reply.json).toMatchObject({ error: { code } });
  expect(reply.text).not.toMatch(/\b(58|120|178|5000)\b/);
  expect(run.harness.requests).toHaveLength(0);
  expect(run.harness.target.opened).toHaveLength(0);
  expect((await run.client.snapshot(run.id)).json).toMatchObject({ status: 'QUEUED' });
}

describe('guards before any paid work', () => {
  it.each([
    ['RUNS_PAUSED', { RUNS_PAUSED: 'true' }, 503, 'NOT_READY'],
    ['a missing call cap', { DEV_MAX_MODEL_CALLS: '' }, 503, 'NOT_READY'],
    ['verified-price mode without rates', { BUDGET_ENFORCEMENT_MODE: 'verified-price' }, 503, 'NOT_READY'],
    ['no time for inference', { MAX_RUN_DURATION_MS: '30000' }, 503, 'NOT_READY'],
    ['the phase call cap', { DEV_MAX_MODEL_CALLS: '11' }, 429, 'BUDGET_EXCEEDED'],
    ['the global call cap', { GLOBAL_MAX_MODEL_CALLS: '11' }, 429, 'BUDGET_EXCEEDED'],
    ['the global target cap', { GLOBAL_MAX_TARGET_ATTEMPTS: '99' }, 429, 'BUDGET_EXCEEDED'],
    [
      'a verified-price cost cap',
      {
        BUDGET_ENFORCEMENT_MODE: 'verified-price',
        SONNET_INPUT_USD_PER_MILLION: '900000',
        SONNET_OUTPUT_USD_PER_MILLION: '900000',
        HAIKU_INPUT_USD_PER_MILLION: '900000',
        HAIKU_OUTPUT_USD_PER_MILLION: '900000',
      },
      429,
      'BUDGET_EXCEEDED',
    ],
  ])('refuses execution on %s and leaves the run queued', async (_label, env, status, code) => {
    const run = await queuedRun({ env });
    await expectRefusedQueued(run, status, code);
    expect(await run.harness.budget('calls_total')).toBe(0);
    expect(await run.harness.redis.exists(`${run.harness.prefix}active`)).toBe(0);
  });

  it('refuses execution while the storage pause flag is set', async () => {
    const run = await queuedRun();
    await run.harness.redis.set(`${run.harness.prefix}paused`, '1');
    await expectRefusedQueued(run, 503, 'NOT_READY');
  });

  it('works in verified-price mode, holding cost before each call', async () => {
    const run = await queuedRun({
      env: {
        BUDGET_ENFORCEMENT_MODE: 'verified-price',
        SONNET_INPUT_USD_PER_MILLION: '1',
        SONNET_OUTPUT_USD_PER_MILLION: '1',
        HAIKU_INPUT_USD_PER_MILLION: '1',
        HAIKU_OUTPUT_USD_PER_MILLION: '1',
      },
      // The scripted gateway's reported cost would be an overage at these rates.
      transport: (inner) => async (params, signal) => {
        const reply = await inner(params, signal);
        return new Response(await reply.text());
      },
    });
    const finished = await run.client.execute(run.id);
    expect(finished.json).toMatchObject({ status: 'COMPLETE', usage: { costMicrousd: null, costSource: 'unknown' } });
    expect(await run.harness.budget('cost_total')).toBeGreaterThan(0);
  });

  it('stops dispatching when the storage pause flag is set during a run', async () => {
    const holder: { harness?: ApiHarness } = {};
    const run = await queuedRun({
      scripts: {
        ...falsifyAndRevise,
        experiment: async (request) => {
          await holder.harness?.redis.set(`${holder.harness.prefix}paused`, '1');
          return falsifyAndRevise.experiment(request);
        },
      },
    });
    holder.harness = run.harness;
    const finished = await run.client.execute(run.id);
    expect(run.harness.requests).toHaveLength(2);
    expect(run.harness.target.submitted).toHaveLength(0);
    expect(finished.json).toMatchObject({ status: 'FAILED', targetAttempts: 0 });
  });

  it('keeps an ambiguous provider failure charged, with unknown usage', async () => {
    const run = await queuedRun({
      transport: () => () => Promise.reject(new Error('connection reset')),
    });
    const finished = await run.client.execute(run.id);
    expect(finished.json).toMatchObject({
      status: 'FAILED',
      errorCode: 'MODEL_UPSTREAM',
      usage: { calls: 1, inputTokens: null, totalTokens: null },
    });
    expect(await run.harness.budget('calls_total')).toBe(1);
  });
});

type Operation = 'append' | 'charge' | 'reserve' | 'settle' | 'finalize' | 'control' | 'other';

const operationOf = (script: string): Operation =>
  script === APPEND_SCRIPT
    ? 'append'
    : script === CHARGE_TARGET_SCRIPT
      ? 'charge'
      : script === RESERVE_CALL_SCRIPT
        ? 'reserve'
        : script === SETTLE_CALL_SCRIPT
          ? 'settle'
          : script === FINALIZE_EXECUTION_SCRIPT
            ? 'finalize'
            : script === CONTROL_SCRIPT
              ? 'control'
              : 'other';

interface Fault {
  /** From the nth call of this operation on, storage fails. */
  operation: Operation;
  from: number;
  /** `every`: all later operations fail too, as in an outage. `once`: only that one call. */
  scope: 'every' | 'once' | 'operation';
  /** The write is applied, and only its reply is lost. */
  applied?: boolean;
}

function faulty(fault: Fault, journal: string[]): (runner: ScriptRunner) => ScriptRunner {
  const seen = new Map<Operation, number>();
  let down = false;
  return (runner) => ({
    async run(script, keys, args) {
      const operation = operationOf(script);
      const count = (seen.get(operation) ?? 0) + 1;
      seen.set(operation, count);
      const hit =
        operation === fault.operation && (fault.scope === 'once' ? count === fault.from : count >= fault.from);
      if (hit && fault.scope === 'every') down = true;
      if (hit || down) {
        if (fault.applied && hit) await runner.run(script, keys, args);
        journal.push(`${operation}:failed`);
        throw new Error('storage unavailable');
      }
      journal.push(operation);
      return runner.run(script, keys, args);
    },
  });
}

/** After the first failed write, no reservation or target charge may succeed. */
function expectNothingPaidAfterFailure(journal: string[]) {
  const first = journal.findIndex((entry) => entry.endsWith(':failed'));
  expect(first).toBeGreaterThanOrEqual(0);
  const later = journal.slice(first + 1);
  expect(later.filter((entry) => entry === 'reserve' || entry === 'charge')).toEqual([]);
}

describe('durable writes', () => {
  it.each([
    ['the first append', 'append', 1, 0, 0],
    ['an append during collection', 'append', 5, 2, 1],
    ['a reservation', 'reserve', 3, 2, 8],
    ['a target charge', 'charge', 3, 2, 2],
    ['a settlement', 'settle', 2, 2, 0],
  ] as const)('stops all paid work after %s fails', async (_label, operation, from, calls, submissions) => {
    const journal: string[] = [];
    const run = await queuedRun({ storage: faulty({ operation, from, scope: 'operation' }, journal) });
    const finished = await run.client.execute(run.id);
    expectNothingPaidAfterFailure(journal);
    expect(run.harness.requests).toHaveLength(calls);
    expect(run.harness.target.submitted).toHaveLength(submissions);
    expect(finished.status, finished.text).toBe(200);
    expect(finished.json['status']).not.toBe('COMPLETE');
    expect(finished.json['status']).toMatch(/^(PARTIAL|FAILED)$/);
    expect(await run.harness.redis.exists(`${run.harness.prefix}active`)).toBe(0);
  });

  it('verifies nothing when the freeze cannot be written', async () => {
    const journal: string[] = [];
    let frozen = false;
    const run = await queuedRun({
      storage: (runner) => ({
        run(script, keys, args) {
          // The append that carries a freeze hash.
          if (script === APPEND_SCRIPT && args[2] !== '') {
            frozen = true;
            return Promise.reject(new Error('storage unavailable'));
          }
          journal.push(operationOf(script));
          return runner.run(script, keys, args);
        },
      }),
    });
    const finished = await run.client.execute(run.id);
    expect(frozen).toBe(true);
    expect(run.harness.target.opened).toEqual(['TRAIN']);
    expect(run.harness.target.submitted.every((entry) => entry.phase === 'TRAIN')).toBe(true);
    expect(finished.json).toMatchObject({
      status: 'PARTIAL',
      errorCode: 'STORAGE_UNAVAILABLE',
      modelHash: null,
      verification: null,
    });
    expect((await run.client.export(run.id)).json).toMatchObject({ verification: null, frozen: null });
  });

  it('writes the freeze before the first holdout submission', async () => {
    const order: string[] = [];
    const run = await queuedRun({
      storage: (runner) => ({
        run(script, keys, args) {
          if (script === APPEND_SCRIPT && args[2] !== '') order.push('freeze');
          return runner.run(script, keys, args);
        },
      }),
      browser: (_target, phase) => {
        order.push(`browser:${phase}`);
        return run.harness.target.create(phase);
      },
    });
    await run.client.execute(run.id);
    expect(order).toEqual(['browser:TRAIN', 'freeze', 'browser:HOLDOUT']);
  });

  it('resends an append whose reply was lost, without duplicating anything', async () => {
    const journal: string[] = [];
    const run = await queuedRun({
      storage: faulty({ operation: 'append', from: 6, scope: 'once', applied: true }, journal),
    });
    const finished = await run.client.execute(run.id);
    expect(journal).toContain('append:failed');
    expect(finished.json).toMatchObject({ status: 'COMPLETE', targetAttempts: run.harness.target.submitted.length });
    const exported = (await run.client.export(run.id)).json;
    expect((exported['observations'] as unknown[]).length).toBe(run.harness.target.submitted.length);
    const events = (await run.client.events(run.id)).json['events'] as { seq: number }[];
    expect(events.map((event) => event.seq)).toEqual(events.map((_event, index) => index + 1));
  });

  it('answers 503 when nothing can be written, then reconciles after the lease is gone', async () => {
    const journal: string[] = [];
    let outage = true;
    const broken = faulty({ operation: 'append', from: 8, scope: 'every' }, journal);
    const run = await queuedRun({
      storage: (runner) => {
        const failing = broken(runner);
        return { run: (...args) => (outage ? failing.run(...args) : runner.run(...args)) };
      },
    });
    const finished = await run.client.execute(run.id);
    expect(finished.status).toBe(503);
    expect(finished.json).toMatchObject({ error: { code: 'STORAGE_UNAVAILABLE' } });
    expectNothingPaidAfterFailure(journal);
    outage = false;
    const dispatched = run.harness.requests.length;

    // While the lease lives, the run is left alone and a repeated execute starts nothing.
    expect((await run.client.execute(run.id)).status).toBe(202);
    expect((await run.client.snapshot(run.id)).json['endedAt']).toBeNull();

    // As when the lease expires after a platform kill.
    await run.harness.redis.del(`${run.harness.prefix}active`);
    const reconciled = await run.client.snapshot(run.id);
    expect(reconciled.json).toMatchObject({
      status: 'PARTIAL',
      errorCode: 'INTERRUPTED',
      usage: { totalTokens: null },
    });
    expect((await run.client.execute(run.id)).json).toEqual(reconciled.json);
    expect(run.harness.requests).toHaveLength(dispatched);
    // Nothing admitted is given back.
    expect(await run.harness.budget('calls_total')).toBe(12);
    const exported = await run.client.export(run.id);
    expect(exported.json).toMatchObject({ reportAvailable: false, rankings: [] });
    const events = (await run.client.events(run.id)).json['events'] as { type: string }[];
    expect(events.filter((event) => event.type === 'run_ended')).toHaveLength(1);
  });

  it('gives up safely when storage is unreachable from the start', async () => {
    const harness = createApiHarness({ storage: () => ({ run: () => Promise.reject(new Error('down')) }) });
    const client = await signedIn(harness);
    const reply = await client.create();
    expect(reply.status).toBe(503);
    expect(reply.json).toMatchObject({ error: { code: 'STORAGE_UNAVAILABLE', retryable: true } });
    expect(harness.requests).toHaveLength(0);
  });

  it('keeps the global limits of an unfinished run when a new owner tries', async () => {
    const journal: string[] = [];
    const run = await queuedRun({
      env: { ...CAPS, DEV_MAX_MODEL_CALLS: '23' },
      storage: faulty({ operation: 'finalize', from: 1, scope: 'once' }, journal),
    });
    expect((await run.client.execute(run.id)).status).toBe(503);
    await run.harness.redis.del(`${run.harness.prefix}active`);
    expect((await run.client.snapshot(run.id)).json).toMatchObject({ errorCode: 'INTERRUPTED' });
    const next = await signedIn(run.harness);
    const id = await next.queued();
    expect((await next.execute(id)).json).toMatchObject({ error: { code: 'BUDGET_EXCEEDED' } });
  });
});
