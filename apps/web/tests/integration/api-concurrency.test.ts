// Concurrent and repeated requests, cancellation from another request, and ownership of the one
// execution lock. Parallel calls in one process over the emulation: not separate instances.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FINALIZE_EXECUTION_SCRIPT } from '../../src/server/infrastructure/redis/run-repository-scripts';
import type { BrowserPort } from '../../src/server/ports/browser';
import { BrowserFailure } from '../../src/server/domain/experiment/failures';
import { challengeUrl, createApiHarness, signedIn, type ApiHarness } from '../fakes/api-harness';
import { falsifyAndRevise, type Scripts } from '../fakes/scripted-agents';
import { tableTarget } from '../fakes/table-browser';

const until = async (condition: () => boolean | Promise<boolean>) => {
  const deadline = Date.now() + 3_000;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('condition not reached');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

/** A script that never answers: only an abort of the request ends the call. */
const hanging = () => new Promise<string>(() => undefined);

const eventTypes = async (client: Awaited<ReturnType<typeof signedIn>>, id: string) =>
  ((await client.events(id)).json['events'] as { type: string }[]).map((event) => event.type);

const noLock = async (harness: ApiHarness) => (await harness.redis.exists(`${harness.prefix}active`)) === 0;

describe('creation', () => {
  it('gives concurrent and repeated requests with one key the same single run', async () => {
    const harness = createApiHarness();
    const client = await signedIn(harness);
    const url = challengeUrl();
    const key = randomUUID();
    const replies = await Promise.all(Array.from({ length: 8 }, () => client.create(url, key)));
    expect(replies.map((reply) => reply.status)).toEqual(Array(8).fill(202));
    expect(new Set(replies.map((reply) => reply.json['runId'])).size).toBe(1);
    expect(await harness.redis.keys(`${harness.prefix}doc:*`)).toHaveLength(1);
    // The same key with another request conflicts.
    const changed = await client.create(challengeUrl(), key);
    expect(changed.status).toBe(409);
    expect(changed.json).toMatchObject({ error: { code: 'CONFLICT' } });
  });

  it('keeps one queued or active run per owner, and frees the place when it ends', async () => {
    const harness = createApiHarness();
    const client = await signedIn(harness);
    const replies = await Promise.all(Array.from({ length: 5 }, () => client.create()));
    expect(replies.filter((reply) => reply.status === 202)).toHaveLength(1);
    const refused = replies.find((reply) => reply.status !== 202);
    expect(refused?.json).toMatchObject({ error: { code: 'BUSY' } });
    const id = String(replies.find((reply) => reply.status === 202)?.json['runId']);
    await client.cancel(id);
    expect((await client.create()).status).toBe(202);
  });

  it('starts no model call, reservation or browser', async () => {
    const harness = createApiHarness();
    const client = await signedIn(harness);
    const id = await client.queued();
    await client.snapshot(id);
    await client.events(id);
    expect(harness.requests).toHaveLength(0);
    expect(harness.target.opened).toHaveLength(0);
    expect(await harness.redis.exists(`${harness.prefix}budget`)).toBe(0);
    expect((await client.snapshot(id)).json).toMatchObject({ status: 'QUEUED', latestSeq: 0 });
  });
});

describe('execution', () => {
  it('runs once however many times it is asked for at the same moment', async () => {
    const harness = createApiHarness();
    const client = await signedIn(harness);
    const id = await client.queued();
    const replies = await Promise.all(Array.from({ length: 6 }, () => client.execute(id)));
    // One held request finishes the run; the others are told it is active or already over.
    expect(replies.every((reply) => reply.status === 200 || reply.status === 202)).toBe(true);
    expect(harness.requests).toHaveLength(7);
    expect(harness.target.opened).toEqual(['TRAIN', 'HOLDOUT']);
    expect(await harness.budget('calls_total')).toBe(7);
    expect(await eventTypes(client, id)).toContain('run_ended');
    const ends = (await eventTypes(client, id)).filter((type) => type === 'run_started');
    expect(ends).toHaveLength(1);
  });

  it('lets one run hold the lock; another stays queued and can run later', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const scripts: Scripts = {
      ...falsifyAndRevise,
      discovery: async (request) => {
        await gate;
        return falsifyAndRevise.discovery(request);
      },
    };
    const harness = createApiHarness({ scripts });
    const first = await signedIn(harness);
    const second = await signedIn(harness);
    const a = await first.queued();
    const b = await second.queued();
    const held = first.execute(a);
    await until(() => harness.requests.length === 1);
    expect((await first.execute(a)).json).toMatchObject({ status: 'DISCOVERING' });
    const busy = await second.execute(b);
    expect(busy.status).toBe(429);
    expect(busy.json).toMatchObject({ error: { code: 'BUSY' } });
    expect((await second.snapshot(b)).json).toMatchObject({ status: 'QUEUED' });
    expect(await harness.budget('calls_total')).toBe(12);
    release();
    expect((await held).status).toBe(200);
    expect(await noLock(harness)).toBe(true);
  });

  it('serves progress while the execute request is still open', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const harness = createApiHarness({
      scripts: {
        ...falsifyAndRevise,
        adversarial: async (request) => {
          await gate;
          return falsifyAndRevise.adversarial(request);
        },
      },
    });
    const client = await signedIn(harness);
    const id = await client.queued();
    const held = client.execute(id);
    await until(() => harness.requests.some((request) => request.role === 'adversarial'));
    const during = await client.snapshot(id);
    expect(during.json).toMatchObject({ status: 'CHALLENGING', round: 1, candidateCount: 1, modelHash: null });
    expect(during.json['validTrainingObservations']).toBe(5);
    expect((await client.events(id)).json['nextAfter']).toBe(during.json['latestSeq']);
    expect((await client.export(id)).status).toBe(409);
    release();
    expect((await held).json).toMatchObject({ status: 'COMPLETE' });
  });
});

describe('cancellation', () => {
  it('ends a queued run directly, and repeating it changes nothing', async () => {
    const harness = createApiHarness();
    const client = await signedIn(harness);
    const id = await client.queued();
    const replies = await Promise.all([client.cancel(id), client.cancel(id), client.cancel(id)]);
    for (const reply of replies) expect([reply.status, reply.json]).toEqual([202, { status: 'CANCELLED' }]);
    expect((await client.snapshot(id)).json).toMatchObject({ status: 'CANCELLED', latestSeq: 2, errorCode: 'CANCELLED' });
    expect((await client.execute(id)).json).toMatchObject({ status: 'CANCELLED' });
    expect(harness.requests).toHaveLength(0);
    expect(await eventTypes(client, id)).toEqual(['stage_changed', 'run_ended']);
  });

  it.each([
    ['the next storage exchange', undefined],
    ['the idle watcher', 20],
  ])('aborts a model call in progress, seen by %s, and keeps it charged', async (_label, watchIntervalMs) => {
    let aborted = false;
    const harness = createApiHarness({
      scripts: { ...falsifyAndRevise, hypothesis: hanging },
      watchIntervalMs: watchIntervalMs ?? 25,
      transport: (inner) => (params, signal) => {
        signal.addEventListener('abort', () => (aborted = true), { once: true });
        return inner(params, signal);
      },
    });
    const client = await signedIn(harness);
    const id = await client.queued();
    const held = client.execute(id);
    await until(() => harness.requests.some((request) => request.role === 'hypothesis'));
    const cancelled = await client.cancel(id);
    expect(cancelled.status).toBe(202);
    const finished = await held;
    expect(aborted).toBe(true);
    expect(finished.json).toMatchObject({
      status: 'CANCELLED',
      cancelRequested: true,
      errorCode: 'CANCELLED',
      validTrainingObservations: 5,
      // The interrupted call's tokens are unknown, never zero.
      usage: { calls: 3, totalTokens: null },
    });
    expect(harness.requests).toHaveLength(3);
    expect(await harness.budget('calls_total')).toBe(3);
    expect(await noLock(harness)).toBe(true);
    expect(harness.target.closed).toEqual(harness.target.opened);
    // Evidence stays readable and exportable.
    const exported = await client.export(id);
    expect(exported.status).toBe(200);
    expect((exported.json['observations'] as unknown[]).length).toBe(5);
  });

  it('aborts a submission in progress and makes no further one', async () => {
    const inner = tableTarget();
    let waiting = false;
    let closed = false;
    const browser = (): BrowserPort => {
      const session = inner.create('TRAIN');
      let count = 0;
      return {
        inspect: (signal) => session.inspect(signal),
        configure: (mapping) => session.configure(mapping),
        async execute(input, signal) {
          if (signal.aborted) throw new BrowserFailure('CANCELLED', 'execute');
          count += 1;
          if (count < 3) return session.execute(input, signal);
          waiting = true;
          await new Promise<void>((resolve) => {
            signal.addEventListener(
              'abort',
              () => {
                resolve();
              },
              { once: true },
            );
          });
          const observed = await session.execute(input, signal);
          return { ...observed, status: 'ERROR', actualCents: null, errorCode: 'CANCELLED' };
        },
        async close() {
          closed = true;
          await session.close();
        },
      };
    };
    const harness = createApiHarness({ browser, watchIntervalMs: 20 });
    const client = await signedIn(harness);
    const id = await client.queued();
    const held = client.execute(id);
    await until(() => waiting);
    await client.cancel(id);
    expect((await held).json).toMatchObject({ status: 'CANCELLED', targetAttempts: 3, validTrainingObservations: 2 });
    expect(closed).toBe(true);
    expect(inner.submitted).toHaveLength(3);
    expect(await harness.budget('targets_total')).toBe(3);
    const observations = (await client.export(id)).json['observations'] as { observation: { errorCode: string } }[];
    expect(observations.at(-1)?.observation.errorCode).toBe('CANCELLED');
  });

  it('wins over a completion that has not been finalized yet', async () => {
    let cancel: () => Promise<unknown> = () => Promise.resolve();
    let done = false;
    const harness = createApiHarness({
      // The cancel is accepted after all work finished and just before finalization.
      storage: (runner) => ({
        async run(script, keys, args) {
          if (!done && script === FINALIZE_EXECUTION_SCRIPT) {
            done = true;
            await cancel();
          }
          return runner.run(script, keys, args);
        },
      }),
    });
    const client = await signedIn(harness);
    const id = await client.queued();
    let accepted: unknown;
    cancel = async () => {
      accepted = (await client.cancel(id)).json;
    };
    const finished = await client.execute(id);
    expect(done).toBe(true);
    expect(accepted).toEqual({ status: 'VERIFYING' });
    expect(finished.json).toMatchObject({ status: 'CANCELLED', errorCode: 'CANCELLED' });
    expect(finished.json['verification']).toMatchObject({ valid: 30 });
    const events = (await client.events(id, Number(finished.json['latestSeq']) - 2)).json['events'];
    expect(events).toMatchObject([
      { type: 'stage_changed', payload: { status: 'CANCELLED' } },
      { type: 'run_ended', payload: { status: 'CANCELLED' } },
    ]);
  });
});
