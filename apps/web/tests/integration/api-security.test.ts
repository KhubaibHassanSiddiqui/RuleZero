// Sessions, origin and input checks, ownership of every run route, and abuse limits.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { RATE_RULES } from '../../src/server/infrastructure/http/api';
import {
  cookieName,
  openSession,
  sealSession,
  sessionConfig,
  sessionCookie,
} from '../../src/server/infrastructure/http/session';
import { APP, challengeUrl, createApiHarness, createClient, signedIn, TARGET } from '../fakes/api-harness';
import { order } from '../fakes/scripted-agents';

const errorOf = (json: Record<string, unknown>) => {
  const { requestId, ...rest } = json['error'] as Record<string, unknown>;
  expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
  return rest;
};

describe('anonymous session', () => {
  const config = sessionConfig({ SESSION_SIGNING_SECRET: Buffer.alloc(32, 3).toString('base64'), APP_ORIGIN: APP });
  const now = Date.parse('2026-11-28T10:00:00Z');
  const owner = 'o'.repeat(43);
  const token = sealSession(config, owner, now);
  const header = (value: string) => `other=1; ${cookieName(config)}=${value}`;

  it('accepts only an unaltered, unexpired cookie signed with this secret', () => {
    expect(openSession(config, header(token), now)).toBe(owner);
    expect(openSession(config, header(token), now + 86_399_000)).toBe(owner);
    expect(openSession(config, header(token), now + 86_400_000)).toBeNull();
    const [version, id, expires, mac] = token.split('.') as [string, string, string, string];
    const altered = [
      `${version}.${'p'.repeat(43)}.${expires}.${mac}`,
      `${version}.${id}.${Number(expires) + 60}.${mac}`,
      `${version}.${id}.${expires}.${mac.slice(0, -1)}${mac.endsWith('A') ? 'B' : 'A'}`,
      `v2.${id}.${expires}.${mac}`,
      `${token}x`,
      '',
      'garbage',
    ];
    for (const value of altered) expect(openSession(config, header(value), now), value).toBeNull();
    const other = sessionConfig({ SESSION_SIGNING_SECRET: Buffer.alloc(32, 4).toString('base64'), APP_ORIGIN: APP });
    expect(openSession(other, header(token), now)).toBeNull();
    expect(openSession(config, null, now)).toBeNull();
    expect(openSession(config, `x=${'a'.repeat(5_000)}`, now)).toBeNull();
  });

  it('is HttpOnly and SameSite=Strict, and Secure with a host prefix on HTTPS', async () => {
    const secure = sessionConfig({ SESSION_SIGNING_SECRET: 'a'.repeat(44), APP_ORIGIN: 'https://app.example' });
    expect(sessionCookie(secure, token)).toBe(
      `__Host-rz_session=${token}; Path=/; Max-Age=86400; HttpOnly; SameSite=Strict; Secure`,
    );
    const client = createClient(createApiHarness().handle);
    const response = await client.start();
    expect(response.json).toEqual({ ready: true });
    const cookie = response.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).not.toContain('Secure');
    expect(cookie).not.toContain('Domain');
  });

  it('keeps the same owner when renewed, and gives a bad cookie a new one', async () => {
    const harness = createApiHarness();
    const client = await signedIn(harness);
    const id = await client.queued();
    const first = client.cookie;
    harness.advance(60_000);
    await client.start();
    expect(client.cookie).not.toBe(first);
    expect((await client.snapshot(id)).status).toBe(200);
    const stranger = createClient(harness.handle);
    await stranger.call('POST', '/api/session', { cookie: `${first ?? ''}x` });
    expect((await client.call('GET', `/api/runs/${id}`, { cookie: null })).status).toBe(404);
  });
});

describe('state-changing requests', () => {
  const posts = ['/api/session', '/api/challenges', '/api/runs'].concat(
    ['execute', 'cancel', 'compare'].map((action) => `/api/runs/${randomUUID()}/${action}`),
  );

  it.each(posts)('%s requires the exact origin and a bounded JSON body', async (path) => {
    const harness = createApiHarness();
    const client = await signedIn(harness);
    for (const origin of [null, 'null', TARGET, `${APP}/`, 'http://localhost:3000.attacker.test', 'https://localhost:3000']) {
      const reply = await client.call('POST', path, { origin });
      expect(reply.status, String(origin)).toBe(403);
      expect(errorOf(reply.json)).toMatchObject({ code: 'ORIGIN_DENIED', retryable: false });
    }
    const bad = [
      { contentType: null },
      { contentType: 'text/plain' },
      { contentType: 'application/x-www-form-urlencoded' },
      { raw: '{' },
      { raw: `{"pad":"${'x'.repeat(17_000)}"}` },
      { body: { unexpected: true } },
      { body: [] },
    ];
    for (const options of bad) {
      const reply = await client.call('POST', path, options);
      expect(reply.status, JSON.stringify(options).slice(0, 40)).toBe(400);
      expect(errorOf(reply.json)).toMatchObject({ code: 'INVALID_INPUT' });
    }
    expect(harness.requests).toHaveLength(0);
  });

  it('refuses creation and challenges without a valid session, writing nothing', async () => {
    const harness = createApiHarness();
    const client = createClient(harness.handle);
    expect((await client.create()).status).toBe(403);
    expect((await client.call('POST', '/api/challenges')).status).toBe(403);
    expect(await harness.redis.keys(`${harness.prefix}*`)).toEqual([]);
  });

  it('accepts only the exact allowlisted challenge link, in UI mode, with an idempotency key', async () => {
    const harness = createApiHarness();
    const client = await signedIn(harness);
    const token = 'abcdefghijklmnopqrstuvwxyz';
    const refused = [
      `http://localhost:3002/challenge/${token}`,
      `http://127.0.0.1:3001/challenge/${token}`,
      `http://user@localhost:3001/challenge/${token}`,
      `${TARGET}/challenge/${token}?x=1`,
      `${TARGET}/challenge/${token}#x`,
      `${TARGET}/editor`,
      `${TARGET}/editor/handoff`,
      `${TARGET}/api/challenges/random`,
      `${TARGET}/challenge/../editor`,
      'http://169.254.169.254/challenge/x',
      'file:///etc/passwd',
    ];
    for (const targetUrl of refused) {
      const reply = await client.create(targetUrl);
      expect(reply.status, targetUrl).toBe(400);
      expect(reply.text).not.toContain(targetUrl);
    }
    const url = challengeUrl();
    const send = (body: unknown, key: string | null) =>
      client.call('POST', '/api/runs', { body, headers: key === null ? {} : { 'idempotency-key': key } });
    expect((await send({ targetUrl: url, mode: 'api' }, randomUUID())).status).toBe(400);
    expect((await send({ targetUrl: url, mode: 'ui', model: 'x' }, randomUUID())).status).toBe(400);
    expect((await send({ targetUrl: url, mode: 'ui' }, null)).status).toBe(400);
    expect((await send({ targetUrl: url, mode: 'ui' }, 'not-a-uuid')).status).toBe(400);
    expect(await harness.redis.keys(`${harness.prefix}doc:*`)).toEqual([]);
  });

  it('accepts only the four experiment inputs in a comparison', async () => {
    const client = await signedIn(createApiHarness());
    const id = await client.queued();
    for (const input of [{ ...order(10), amountCents: 150 }, { ...order(10), extra: 1 }, {}]) {
      expect((await client.compare(id, input)).status).toBe(400);
    }
    // A queued run has no frozen model.
    const early = await client.compare(id, order(10));
    expect(early.status).toBe(409);
    expect(errorOf(early.json)).toMatchObject({ code: 'CONFLICT' });
  });
});

describe('ownership', () => {
  it('answers another owner exactly as it answers a run that does not exist, on every route', async () => {
    const harness = createApiHarness();
    const owner = await signedIn(harness);
    const stranger = await signedIn(harness);
    const anonymous = createClient(harness.handle);
    const id = await owner.queued();
    await owner.execute(id);
    const calls = harness.requests.length;
    const missing = randomUUID();
    const routes = (runId: string, client: typeof owner) => [
      () => client.snapshot(runId),
      () => client.events(runId),
      () => client.export(runId),
      () => client.execute(runId),
      () => client.cancel(runId),
      () => client.compare(runId, order(10)),
    ];
    for (const [client, runId] of [
      [stranger, id],
      [anonymous, id],
      [owner, missing],
      [owner, 'not-a-uuid'],
    ] as const) {
      for (const route of routes(runId, client)) {
        const reply = await route();
        expect(reply.status).toBe(404);
        expect(errorOf(reply.json)).toEqual({ code: 'NOT_FOUND', message: 'The run is not available.', retryable: false });
        expect(reply.headers.get('cache-control')).toBe('no-store');
      }
    }
    expect(harness.requests).toHaveLength(calls);
    expect((await owner.snapshot(id)).json).toMatchObject({ status: 'COMPLETE', cancelRequested: false, manualRemaining: 5 });
  });

  it('rejects a malformed or unknown cursor', async () => {
    const client = await signedIn(createApiHarness());
    const id = await client.queued();
    for (const query of ['after=-1', 'after=1.5', 'after=x', 'after=1001', 'after=01', 'after=0&after=1', 'limit=5']) {
      const reply = await client.call('GET', `/api/runs/${id}/events?${query}`);
      expect(reply.status, query).toBe(400);
    }
    expect((await client.call('GET', `/api/runs/${id}/events`)).json).toMatchObject({ nextAfter: 0, hasMore: false });
  });
});

describe('abuse limits', () => {
  it('lets one session create many runs, and still limits creation for everyone together', async () => {
    const harness = createApiHarness();
    const one = await signedIn(harness);
    // Judges may run as often as they like: one session is not held to a couple of runs an hour.
    for (let index = 0; index < 8; index += 1) await one.cancel(await one.queued());
    let created = 8;
    for (let index = 0; index < 100; index += 1) {
      const fresh = await signedIn(harness);
      if ((await fresh.create()).status === 202) created += 1;
    }
    expect(created).toBe(100);
    const over = await (await signedIn(harness)).create();
    expect(errorOf(over.json)).toMatchObject({ code: 'RATE_LIMIT' });
  }, 60_000);

  it('keeps every shared limit above what one session may send', () => {
    expect(Object.values(RATE_RULES).map((rule) => [rule.route, rule.ownerLimit, rule.globalLimit])).toEqual([
      // A session may create as many runs as everyone together (owner decision, docs/17).
      ['create', 100, 100],
      ['execute', 6, 300],
      ['read', 90, 3_000],
      ['cancel', 10, 300],
      ['compare', 10, 150],
      ['challenge', 5, 150],
      ['challenge-hour', 30, 150],
    ]);
  });

  it('limits polling, cancelling and executing', async () => {
    const harness = createApiHarness();
    const client = await signedIn(harness);
    const id = await client.queued();
    const polls = [];
    for (let index = 0; index < 95; index += 1) polls.push((await client.snapshot(id)).status);
    expect(polls.filter((status) => status === 200)).toHaveLength(90);
    expect((await client.events(id)).status).toBe(429);
    const paused = createApiHarness({ env: { RUNS_PAUSED: 'true' } });
    const other = await signedIn(paused);
    const queued = await other.queued();
    const executes = [];
    for (let index = 0; index < 8; index += 1) executes.push((await other.execute(queued)).status);
    expect(executes.filter((status) => status === 503)).toHaveLength(6);
    expect(executes.slice(6)).toEqual([429, 429]);
    const cancels = [];
    for (let index = 0; index < 12; index += 1) cancels.push((await other.cancel(queued)).status);
    expect(cancels.filter((status) => status === 202)).toHaveLength(10);
  });
});
