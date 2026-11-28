// The parts of the web client that act: the API boundary, starting runs, polling and the pop-up
// hand-off, with an injected fetch, API, timers and window.
import { describe, expect, it, vi } from 'vitest';
import { createApiClient, filenameOf, type ApiClient, type ApiFailure, type ApiResult } from '../../src/client/api/client';
import { CLOSED_CHECK_MS, openHandoff, type HandoffWindow } from '../../src/client/handoff/popup';
import { createLaunchStore } from '../../src/client/launch/launch-store';
import { createRunPoller, mergeEvents, type RunFeed } from '../../src/client/run/poller';
import type { RunMemory } from '../../src/client/storage';
import type { RunEvent, RunStatus } from '../../src/shared/contract/events';
import type { RunSnapshot } from '../../src/shared/contract/snapshot';

const RUN = '00000000-0000-4000-8000-000000000001';
const LINK = 'https://target.example/challenge/SYNTHETIC-not-a-real-token';
const ok = <T>(data: T): ApiResult<T> => ({ ok: true, data });
const refused = (code: string, status = 429, message = 'm'): ApiResult<never> => ({
  ok: false,
  failure: { kind: 'api', code, status, message, requestId: 'r', retryable: false },
});
const lost: ApiResult<never> = { ok: false, failure: { kind: 'network' } };

describe('API boundary', () => {
  const client = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    createApiClient({
      fetch: () => Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers })),
    });

  it('keeps a refusal, a lost reply and a malformed reply apart', async () => {
    const error = { error: { code: 'BUSY', message: 'm', retryable: true, requestId: 'r' } };
    expect(await client(429, error).createRun(LINK, RUN)).toMatchObject({ ok: false, failure: { kind: 'api', code: 'BUSY' } });
    const network = createApiClient({ fetch: () => Promise.reject(new TypeError('down')) });
    expect(await network.createRun(LINK, RUN)).toEqual({ ok: false, failure: { kind: 'network' } });
    expect(await client(202, '<html>').createRun(LINK, RUN)).toEqual({ ok: false, failure: { kind: 'invalid', status: 202 } });
    // A success of the wrong shape is not used, and neither is an extra field.
    expect(await client(202, { runId: RUN, status: 'QUEUED', cost: 1 }).createRun(LINK, RUN)).toMatchObject({
      failure: { kind: 'invalid' },
    });
  });

  it('reads health as available, paused or unavailable', async () => {
    expect(await client(200, { status: 'ok', paused: false }).health()).toBe('available');
    expect(await client(200, { status: 'ok', paused: true }).health()).toBe('paused');
    expect(await client(503, { status: 'unavailable' }).health()).toBe('unavailable');
  });

  it('sends the idempotency key and JSON, and never puts the link in the address', async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const api = createApiClient({
      fetch: (url, init) => {
        sent.push({ url: url as string, init: init ?? {} });
        return Promise.resolve(new Response('{}', { status: 500 }));
      },
    });
    await api.createRun(LINK, 'key-1');
    expect(sent[0]?.url).toBe('/api/runs');
    expect(sent[0]?.init.headers).toEqual({ 'content-type': 'application/json', 'idempotency-key': 'key-1' });
    expect(sent[0]?.init.body).toBe(JSON.stringify({ targetUrl: LINK, mode: 'ui' }));
    expect(sent[0]?.init.redirect).toBe('error');
  });

  it('takes a download name only from a well-formed content-disposition', () => {
    expect(filenameOf(`attachment; filename="rulezero-run-${RUN}.json"`)).toBe(`rulezero-run-${RUN}.json`);
    for (const header of [null, 'inline', 'attachment; filename="../x"', 'attachment; filename=".hidden"']) {
      expect(filenameOf(header)).toBeNull();
    }
  });
});

function launchSetup(overrides: Partial<Record<keyof ApiClient, unknown>> = {}) {
  const calls: string[] = [];
  const keys: string[] = [];
  const record =
    <T>(name: string, value: T) =>
    () => {
      calls.push(name);
      return Promise.resolve(value);
    };
  const api = {
    health: record('health', 'available'),
    session: record('session', ok({ ready: true as const })),
    createChallenge: record('challenge', ok({ challengeUrl: LINK, expiresAt: '2099-01-01T00:00:00.000Z' })),
    createRun: (url: string, key: string) => {
      calls.push('create');
      keys.push(`${key} ${url}`);
      return Promise.resolve(ok({ runId: RUN, status: 'QUEUED' as const }));
    },
    execute: record('execute', ok({ kind: 'active' as const, status: 'DISCOVERING' as const })),
    ...overrides,
  } as unknown as ApiClient;
  const remembered: string[] = [];
  let sentAt: number | null = null;
  const memory: RunMemory = {
    recentRuns: () => [],
    rememberRun: (runId) => void remembered.push(runId),
    forgetRun: () => undefined,
    markCreateSent: () => {
      sentAt = 1;
    },
    clearCreateSent: () => {
      sentAt = null;
    },
    unansweredCreateAt: () => sentAt,
  };
  let next = 0;
  const store = createLaunchStore({ api, memory, newKey: () => `key-${(next += 1)}` });
  const count = (name: string) => calls.filter((call) => call === name).length;
  return { store, calls, keys, count, remembered, memory };
}

describe('starting runs', () => {
  it('does nothing until asked', () => {
    expect(launchSetup().calls).toEqual([]);
  });

  it('creates one challenge, one run and one execute for concurrent starts', async () => {
    const { store, count, remembered } = launchSetup();
    const [first, second] = await Promise.all([store.startInstant(), store.startInstant()]);
    expect([first, second]).toEqual([{ runId: RUN }, null]);
    expect([count('challenge'), count('create'), count('execute')]).toEqual([1, 1, 1]);
    expect(remembered).toEqual([RUN]);
  });

  it('joins the open execute instead of sending another', async () => {
    let finish: (value: unknown) => void = () => undefined;
    let executes = 0;
    const { store } = launchSetup({
      execute: () => {
        executes += 1;
        return new Promise((done) => {
          finish = done;
        });
      },
    });
    await store.startInstant();
    const again = store.executeQueued(RUN);
    void store.executeQueued(RUN);
    expect(executes).toBe(1);
    expect(store.getState().runs[RUN]?.execute).toEqual({ state: 'sending' });
    finish(lost);
    await again;
    // A broken held request is "lost", not a refusal, and nothing is sent again by itself.
    expect(store.getState().runs[RUN]?.execute).toMatchObject({ state: 'lost' });
    expect(executes).toBe(1);
  });

  it.each([
    ['network', lost],
    ['invalid reply', { ok: false, failure: { kind: 'invalid', status: 504 } as ApiFailure }],
    ['STORAGE_UNAVAILABLE', refused('STORAGE_UNAVAILABLE', 503)],
    ['INTERNAL', refused('INTERNAL', 500)],
  ])('keeps the key after %s and resends the identical request', async (_name, reply) => {
    const replies = [reply, ok({ runId: RUN, status: 'QUEUED' as const })];
    const sent: string[] = [];
    const { store, count, memory } = launchSetup({
      createRun: (url: string, key: string) => {
        sent.push(`${key} ${url}`);
        return Promise.resolve(replies.shift());
      },
    });
    expect(await store.startInstant()).toBeNull();
    expect(store.getState().pending).not.toBeNull();
    expect(memory.unansweredCreateAt()).not.toBeNull();
    // Another start is not accepted while a create is unanswered.
    expect(await store.startInstant()).toBeNull();
    expect(sent).toHaveLength(1);
    expect(count('execute')).toBe(0);
    expect(await store.resendCreate()).toEqual({ runId: RUN });
    expect(sent[1]).toBe(sent[0]);
    expect(memory.unansweredCreateAt()).toBeNull();
    expect(count('execute')).toBe(1);
  });

  it.each(['BUSY', 'RATE_LIMIT'])('keeps the unused challenge after a %s refusal', async (code) => {
    const replies: ApiResult<unknown>[] = [refused(code), ok({ runId: RUN, status: 'QUEUED' })];
    const { store, count } = launchSetup({ createRun: () => Promise.resolve(replies.shift()) });
    expect(await store.startInstant()).toBeNull();
    expect(store.getState()).toMatchObject({ pending: null, problem: { context: 'create' }, challenge: { url: LINK } });
    expect(await store.startInstant()).toEqual({ runId: RUN });
    expect(count('challenge')).toBe(1);
  });

  it('discards a challenge the server refuses as input, and does not reuse an expired one', async () => {
    const bad = launchSetup({ createRun: () => Promise.resolve(refused('INVALID_INPUT', 400)) });
    await bad.store.startInstant();
    expect(bad.store.getState().challenge).toBeNull();
    const old = launchSetup({
      createChallenge: () => Promise.resolve(ok({ challengeUrl: LINK, expiresAt: '2000-01-01T00:00:00.000Z' })),
      createRun: () => Promise.resolve(refused('BUSY')),
    });
    let challenges = 0;
    const store = createLaunchStore({
      api: {
        health: () => Promise.resolve('available'),
        session: () => Promise.resolve(ok({ ready: true })),
        createChallenge: () => {
          challenges += 1;
          return Promise.resolve(ok({ challengeUrl: LINK, expiresAt: '2000-01-01T00:00:00.000Z' }));
        },
        createRun: () => Promise.resolve(refused('BUSY')),
      } as unknown as ApiClient,
      memory: old.memory,
      newKey: () => 'k',
    });
    await store.startInstant();
    await store.startInstant();
    expect(challenges).toBe(2);
  });

  it.each(['paused', 'unavailable'])('sends nothing that starts anything while %s', async (health) => {
    const { store, calls } = launchSetup({ health: () => Promise.resolve(health) });
    expect(await store.startInstant()).toBeNull();
    expect(await store.startWithChallenge({ url: LINK, expiresAt: null, source: 'pasted' })).toBeNull();
    expect(calls).toEqual([]);
    expect(store.getState().blocked).toBe(health);
  });

  it('renews the session once when create says one is required, with the same key', async () => {
    const replies: ApiResult<unknown>[] = [
      refused('ORIGIN_DENIED', 403, 'A valid session is required.'),
      ok({ runId: RUN, status: 'QUEUED' }),
    ];
    const sent: string[] = [];
    const { store, count } = launchSetup({
      createRun: (_url: string, key: string) => {
        sent.push(key);
        return Promise.resolve(replies.shift());
      },
    });
    expect(await store.startInstant()).toEqual({ runId: RUN });
    expect(sent).toEqual(['key-1', 'key-1']);
    expect(count('session')).toBe(2);
  });

  it('holds a hand-off link without sending anything', () => {
    const { store, calls } = launchSetup();
    store.holdCustomChallenge(LINK, '2099-01-01T00:00:00.000Z');
    expect(store.getState().challenge).toMatchObject({ source: 'custom' });
    expect(calls).toEqual([]);
  });
});

const event = (seq: number) => ({ runId: RUN, seq, type: 'run_started' }) as unknown as RunEvent;

function pollSetup(script: { status: () => RunStatus; latestSeq: () => number }) {
  const timers: { handler: () => void; ms: number }[] = [];
  const feeds: RunFeed[] = [];
  const log: string[] = [];
  const overrides: { snapshot: ApiResult<RunSnapshot>[]; hidden: boolean; gate: Promise<void> | null } = {
    snapshot: [],
    hidden: false,
    gate: null,
  };
  let inFlight = 0;
  let concurrent = 0;
  const poller = createRunPoller({
    runId: RUN,
    api: {
      session: () => {
        log.push('session');
        return Promise.resolve(ok({ ready: true as const }));
      },
      snapshot: async () => {
        log.push('snapshot');
        inFlight += 1;
        concurrent = Math.max(concurrent, inFlight);
        if (overrides.gate) await overrides.gate;
        inFlight -= 1;
        return (
          overrides.snapshot.shift() ??
          ok({ runId: RUN, status: script.status(), latestSeq: script.latestSeq() } as RunSnapshot)
        );
      },
      events: (_id: string, after: number) => {
        log.push(`events ${after}`);
        const last = Math.min(after + 2, script.latestSeq());
        // The page overlaps the cursor by one, as a repeated delivery would.
        const page = Array.from({ length: last - after }, (_, i) => event(after + i + 1));
        return Promise.resolve(
          ok({ events: after > 0 ? [event(after), ...page] : page, nextAfter: last, hasMore: last < script.latestSeq() }),
        );
      },
    },
    onChange: (feed) => feeds.push(feed),
    expectingStart: () => false,
    isHidden: () => overrides.hidden,
    schedule: (handler, ms) => timers.push({ handler, ms }),
    unschedule: (handle) => {
      const index = (handle as number) - 1;
      const timer = timers[index];
      if (timer) timers[index] = { ...timer, handler: () => undefined };
    },
  });
  const settle = () => new Promise((done) => setTimeout(done, 0));
  const fire = async () => {
    timers.at(-1)?.handler();
    await settle();
  };
  return { poller, timers, feeds, log, overrides, settle, fire, concurrent: () => concurrent };
}

describe('polling', () => {
  it('renews the session, drains pages in order without duplicates, and waits 2 s while active', async () => {
    const setup = pollSetup({ status: () => 'COLLECTING', latestSeq: () => 5 });
    setup.poller.start();
    setup.poller.start();
    await setup.settle();
    expect(setup.log).toEqual(['session', 'snapshot', 'events 0', 'events 2', 'events 4']);
    expect(setup.poller.getFeed().events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(setup.timers.map((t) => t.ms)).toEqual([2_000]);
    await setup.fire();
    // Nothing new: no events read is spent.
    expect(setup.log.slice(5)).toEqual(['snapshot']);
    setup.poller.stop();
  });

  it('stops at a terminal status once the events are read', async () => {
    const setup = pollSetup({ status: () => 'COMPLETE', latestSeq: () => 2 });
    setup.poller.start();
    await setup.settle();
    expect(setup.poller.getFeed()).toMatchObject({ connection: 'done', eventsComplete: true });
    expect(setup.timers).toHaveLength(0);
  });

  it('reads a queued run it is not executing slowly, and a hidden tab slowly', async () => {
    const queued = pollSetup({ status: () => 'QUEUED', latestSeq: () => 0 });
    queued.poller.start();
    await queued.settle();
    expect(queued.timers.at(-1)?.ms).toBe(10_000);
    const hidden = pollSetup({ status: () => 'COLLECTING', latestSeq: () => 0 });
    hidden.overrides.hidden = true;
    hidden.poller.start();
    await hidden.settle();
    expect(hidden.timers.at(-1)?.ms).toBe(10_000);
  });

  it('backs off on failures, waits longer when limited, keeps the data and recovers', async () => {
    const setup = pollSetup({ status: () => 'COLLECTING', latestSeq: () => 2 });
    setup.poller.start();
    await setup.settle();
    setup.overrides.snapshot.push(lost, lost, lost, lost, lost, lost);
    const waits: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      await setup.fire();
      waits.push(setup.timers.at(-1)?.ms ?? 0);
    }
    expect(waits).toEqual([4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
    expect(setup.poller.getFeed()).toMatchObject({ connection: 'reconnecting' });
    expect(setup.poller.getFeed().events).toHaveLength(2);
    await setup.fire();
    expect(setup.poller.getFeed().connection).toBe('live');
    setup.overrides.snapshot.push(refused('RATE_LIMIT'), refused('RATE_LIMIT'));
    await setup.fire();
    expect(setup.timers.at(-1)?.ms).toBe(20_000);
    expect(setup.poller.getFeed().connection).toBe('limited');
    await setup.fire();
    expect(setup.timers.at(-1)?.ms).toBe(40_000);
    setup.poller.stop();
  });

  it('gives up on a 404 without claiming why', async () => {
    const setup = pollSetup({ status: () => 'COLLECTING', latestSeq: () => 0 });
    setup.overrides.snapshot.push(refused('NOT_FOUND', 404));
    setup.poller.start();
    await setup.settle();
    expect(setup.poller.getFeed().connection).toBe('unavailable');
    expect(setup.timers).toHaveLength(0);
  });

  it('never overlaps reads, and publishes and plans nothing after it is stopped', async () => {
    const setup = pollSetup({ status: () => 'COLLECTING', latestSeq: () => 0 });
    let release: () => void = () => undefined;
    setup.overrides.gate = new Promise((done) => {
      release = done;
    });
    setup.poller.start();
    await setup.settle();
    setup.poller.refresh();
    setup.poller.refresh();
    expect(setup.log.filter((l) => l === 'snapshot')).toHaveLength(1);
    setup.poller.stop();
    const published = setup.feeds.length;
    release();
    await setup.settle();
    expect(setup.concurrent()).toBe(1);
    expect(setup.feeds).toHaveLength(published);
    expect(setup.timers).toHaveLength(0);
  });

  it('keeps the first copy of an event', () => {
    expect(mergeEvents([event(2)], [event(1), event(2), event(1)]).map((e) => e.seq)).toEqual([1, 2]);
  });
});

describe('pop-up hand-off', () => {
  const origin = 'https://target.example';
  const message = { type: 'legacymart.challenge', version: 1, challengeUrl: LINK, expiresAt: '2099-01-01T00:00:00.000Z' };

  function host(blocked = false) {
    const opened = { closed: false };
    const listeners = new Set<(event: MessageEvent) => void>();
    const intervals = new Map<number, () => void>();
    const openCalls: string[][] = [];
    const window: HandoffWindow = {
      addEventListener: (_type, listener) => void listeners.add(listener),
      removeEventListener: (_type, listener) => void listeners.delete(listener),
      open: (...args) => {
        openCalls.push(args);
        return blocked ? null : opened;
      },
      setInterval: (handler, ms) => {
        expect(ms).toBe(CLOSED_CHECK_MS);
        intervals.set(intervals.size + 1, handler);
        return intervals.size;
      },
      clearInterval: (handle) => void intervals.delete(handle),
    };
    const send = (data: unknown, from: { origin?: string; source?: unknown } = {}) => {
      for (const listener of [...listeners]) {
        listener({ data, origin: from.origin ?? origin, source: 'source' in from ? from.source : opened } as MessageEvent);
      }
    };
    const tick = () => {
      for (const handler of [...intervals.values()]) handler();
    };
    return { window, opened, listeners, intervals, openCalls, send, tick };
  }

  it('opens the hand-off page without noopener and accepts only the exact message', () => {
    const setup = host();
    const callbacks = { onChallenge: vi.fn(), onClosed: vi.fn() };
    expect(openHandoff(setup.window, origin, callbacks).ok).toBe(true);
    expect(setup.openCalls[0]?.[0]).toBe(`${origin}/editor/handoff`);
    expect(setup.openCalls[0]?.join()).not.toContain('noopener');
    setup.send(message, { origin: 'https://evil.example' });
    setup.send(message, { source: {} });
    setup.send(message, { source: null });
    setup.send({ ...message, version: 2 });
    setup.send({ ...message, extra: 1 });
    setup.send({ ...message, challengeUrl: 'https://evil.example/challenge/x' });
    setup.send('text');
    expect(callbacks.onChallenge).not.toHaveBeenCalled();
    setup.send(message);
    setup.send(message);
    expect(callbacks.onChallenge).toHaveBeenCalledExactlyOnceWith({ challengeUrl: LINK, expiresAt: message.expiresAt });
    expect([setup.listeners.size, setup.intervals.size]).toEqual([0, 0]);
  });

  it('reports a blocked and an early-closed window, and removes its listeners', () => {
    const blocked = host(true);
    expect(openHandoff(blocked.window, origin, { onChallenge: vi.fn(), onClosed: vi.fn() })).toEqual({
      ok: false,
      reason: 'blocked',
    });
    expect(blocked.listeners.size).toBe(0);
    const setup = host();
    const callbacks = { onChallenge: vi.fn(), onClosed: vi.fn() };
    openHandoff(setup.window, origin, callbacks);
    setup.tick();
    expect(callbacks.onClosed).not.toHaveBeenCalled();
    setup.opened.closed = true;
    setup.tick();
    expect(callbacks.onClosed).toHaveBeenCalledOnce();
    expect([setup.listeners.size, setup.intervals.size]).toEqual([0, 0]);
  });
});
