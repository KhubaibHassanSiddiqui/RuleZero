// Per-address limits, as a hosted deployment applies them: HTTPS origins and the platform's address
// header, over the real handlers on the emulation. It shows nothing about Vercel or Upstash.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { challengeUrl, createApiHarness, createClient } from '../fakes/api-harness';

const WEB = 'https://rulezero.example';
const SHOP = 'https://legacymart.example';
const ONE = '203.0.113.7';
const OTHER = '198.51.100.9';

const link = () => challengeUrl(undefined, SHOP);

function hosted(env: Record<string, string> = {}) {
  return createApiHarness({
    env: { VERCEL_ENV: 'production', APP_ORIGIN: WEB, TARGET_PUBLIC_ORIGIN: SHOP, ...env },
    // LegacyMart's random-challenge reply, as the web server reads it.
    fetch: () =>
      Promise.resolve(
        Response.json(
          { challengeUrl: link(), expiresAt: new Date(Date.now() + 86_400_000).toISOString() },
          { status: 201 },
        ),
      ),
  });
}

type Harness = ReturnType<typeof hosted>;

/** A new session whose every request arrives from this address, as the platform would report it. */
async function visitor(harness: Harness, address: string) {
  const client = createClient((request) => {
    request.headers.set('x-real-ip', address);
    return harness.handle(request);
  }, WEB);
  await client.start();
  return client;
}

const codeOf = (reply: { json: Record<string, unknown> }) => (reply.json['error'] as { code: string } | undefined)?.code;

const sharedCount = async (harness: Harness, route: string) => {
  const [key] = await harness.redis.keys(`${harness.prefix}rl:${route}:all:*`);
  return Number(key === undefined ? 0 : await harness.redis.get(key));
};

describe('limits per network address', () => {
  it("allows ten creates an hour however many sessions are made, and spends nobody else's share", async () => {
    const harness = hosted();
    const statuses: number[] = [];
    for (let index = 0; index < 13; index += 1) {
      statuses.push((await (await visitor(harness, ONE)).create(link())).status);
    }
    expect(statuses).toEqual([...Array<number>(10).fill(202), 429, 429, 429]);
    expect(await sharedCount(harness, 'create')).toBe(10);
    expect((await (await visitor(harness, OTHER)).create(link())).status).toBe(202);
  });

  it('allows ten new challenges an hour', async () => {
    const harness = hosted();
    const statuses: number[] = [];
    for (let index = 0; index < 12; index += 1) {
      statuses.push((await (await visitor(harness, ONE)).call('POST', '/api/challenges')).status);
    }
    expect(statuses).toEqual([...Array<number>(10).fill(201), 429, 429]);
    expect(await sharedCount(harness, 'challenge')).toBe(10);
    expect((await (await visitor(harness, OTHER)).call('POST', '/api/challenges')).status).toBe(201);
  });

  it('lets one network have six runs admitted a day, and leaves the seventh queued', async () => {
    const harness = hosted();
    const admit = async (address: string) => {
      const client = await visitor(harness, address);
      const id = await client.queued(link());
      return { client, id, reply: await client.execute(id) };
    };
    for (let index = 0; index < 6; index += 1) expect((await admit(ONE)).reply.status).toBe(200);
    const spent = await harness.budget('calls_total');
    const calls = harness.requests.length;

    const seventh = await admit(ONE);
    expect(seventh.reply.status).toBe(429);
    expect(codeOf(seventh.reply)).toBe('RATE_LIMIT');
    expect((await seventh.client.snapshot(seventh.id)).json).toMatchObject({ status: 'QUEUED' });
    expect(await harness.budget('calls_total')).toBe(spent);
    expect(harness.requests).toHaveLength(calls);

    expect((await admit(OTHER)).reply.status).toBe(200);
    // The count is the day's: a later day has room again.
    harness.advance(86_400_000);
    expect((await admit(ONE)).reply.status).toBe(200);
  }, 120_000);

  it('does not count an execute that admitted nothing', async () => {
    const harness = hosted();
    const client = await visitor(harness, ONE);
    const id = await client.queued(link());
    // Someone else holds the one lease.
    await harness.redis.set(`${harness.prefix}active`, 'another-run');
    for (let index = 0; index < 5; index += 1) expect(codeOf(await client.execute(id))).toBe('BUSY');
    expect(await harness.redis.keys(`${harness.prefix}rl:ip-run:*`)).toEqual([]);
    await harness.redis.del(`${harness.prefix}active`);
    expect((await client.execute(id)).status).toBe(200);
    expect(await sharedCount(harness, 'ip-run')).toBe(1);
  });

  it('counts nothing while paused', async () => {
    const harness = hosted({ RUNS_PAUSED: 'true' });
    const client = await visitor(harness, ONE);
    const id = await client.queued(link());
    expect((await client.execute(id)).status).toBe(503);
    expect(await harness.redis.keys(`${harness.prefix}rl:ip-run:*`)).toEqual([]);
  });

  it('stores only a keyed hash of the address, and every address counter expires', async () => {
    const harness = hosted();
    const client = await visitor(harness, ONE);
    await client.call('POST', '/api/challenges');
    await client.execute(await client.queued(link()));
    const stored = await harness.stored();
    const counters = [...stored.keys()].filter((key) => key.includes(':rl:ip-'));
    expect(counters.length).toBeGreaterThanOrEqual(6);
    for (const key of counters) expect(await harness.redis.ttl(key), key).toBeGreaterThan(0);
    expect(JSON.stringify([...stored])).not.toContain(ONE);
    expect(harness.logs.join('\n')).not.toContain(ONE);
  });

  it('ignores a claimed address outside a hosted deployment', async () => {
    const harness = createApiHarness();
    for (let index = 0; index < 13; index += 1) {
      const client = createClient(harness.handle);
      await client.start();
      const reply = await client.call('POST', '/api/runs', {
        body: { targetUrl: challengeUrl(), mode: 'ui' },
        headers: { 'idempotency-key': randomUUID(), 'x-real-ip': ONE },
      });
      expect(reply.status).toBe(202);
    }
    expect(await harness.redis.keys(`${harness.prefix}rl:ip-*`)).toEqual([]);
  });
});
