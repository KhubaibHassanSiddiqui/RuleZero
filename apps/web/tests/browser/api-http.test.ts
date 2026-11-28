// The API over real HTTP: create, execute while polling, snapshot, compare and export, against the
// real built LegacyMart through real Chromium, with the real orchestrator, repository and ledger
// Lua (on the emulation) and evaluator. Model replies are scripted: this is not evidence about a
// real model, about Upstash or about Vercel. Part of `pnpm test:e2e`; run `pnpm build` first.
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PlaywrightBrowser } from '../../src/server/infrastructure/browser/playwright-browser';
import { createApiHarness, createClient, type ApiHarness } from '../fakes/api-harness';
import { listen, shut, startBuiltTarget } from '../fakes/built-target';
import { falsifyAndRevise, order, propose, ruleModel, type Scripts } from '../fakes/scripted-agents';

/** Names of LegacyMart's hidden settings and presets: none may reach RuleZero in any form. */
const HIDDEN_NAMES = [
  'goldDiscountBps',
  'bulkThresholdCents',
  'bulkDiscountBps',
  'weekendGoldBonusBps',
  'internationalSurchargeCents',
  'internationalExcludesDiscounts',
  'discountCapBps":2',
  'Preset A',
  'TARGET_CHALLENGE_KEY',
];

let target: Awaited<ReturnType<typeof startBuiltTarget>>;
const servers: Server[] = [];

beforeAll(async () => {
  target = await startBuiltTarget();
}, 90_000);

afterAll(async () => {
  await Promise.all(servers.map(shut));
  await target.stop();
});

/** Serves the real handlers over HTTP, as the app directory routes them. */
async function serve(scripts: Scripts) {
  const holder: { harness?: ApiHarness } = {};
  const server = createServer((incoming, outgoing) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of incoming) chunks.push(chunk as Buffer);
      const request = new Request(`${origin}${incoming.url ?? '/'}`, {
        method: incoming.method ?? 'GET',
        headers: incoming.headers as Record<string, string>,
        ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
      });
      if (!holder.harness) throw new Error('not ready');
      const response = await holder.harness.handle(request);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    })().catch(() => outgoing.destroy());
  });
  servers.push(server);
  const origin = `http://localhost:${await listen(server)}`;
  const sessions: PlaywrightBrowser[] = [];
  const harness = createApiHarness({
    scripts,
    env: { APP_ORIGIN: origin, TARGET_PUBLIC_ORIGIN: target.origin },
    fetch: globalThis.fetch,
    browser: (ref, phase) => {
      const session = new PlaywrightBrowser({ target: ref, phase });
      sessions.push(session);
      return session;
    },
  });
  holder.harness = harness;
  const client = createClient((request) => fetch(request), origin);
  await client.start();
  return { harness, client, sessions };
}

const calculationPosts = () => target.arrived.filter((line) => /^POST \/api\/challenges\/[^/]+\/calculate$/.test(line));

describe('create, execute, poll, compare and export over HTTP', () => {
  it('discovers a hidden challenge through the visible form while progress is polled', async () => {
    // The judge's side: settings that only LegacyMart receives.
    const created = await fetch(`${target.origin}/api/challenges`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        goldDiscountBps: 1_000,
        bulkThresholdCents: 20_000,
        bulkDiscountBps: 0,
        weekendGoldBonusBps: 0,
        internationalSurchargeCents: 500,
        internationalExcludesDiscounts: false,
        discountCapBps: null,
      }),
    });
    const { challengeUrl } = (await created.json()) as { challengeUrl: string };
    const token = challengeUrl.split('/').at(-1) ?? '';
    target.arrived.length = 0;

    const { harness, client, sessions } = await serve(falsifyAndRevise);
    const id = await client.queued(challengeUrl);
    expect(target.arrived).toEqual([]);

    const progress = { finished: false };
    /** Read through a function: it changes while a poll is awaited. */
    const finished = () => progress.finished;
    const execution = client.execute(id).finally(() => {
      progress.finished = true;
    });
    const seen: { status: string; latestSeq: number }[] = [];
    const events: number[] = [];
    let cursor = 0;
    while (!finished()) {
      const snapshot = await client.snapshot(id);
      if (snapshot.status === 200) {
        seen.push(snapshot.json as unknown as { status: string; latestSeq: number });
      }
      const page = await client.events(id, cursor);
      if (page.status === 200) {
        events.push(...(page.json['events'] as { seq: number }[]).map((event) => event.seq));
        cursor = Number(page.json['nextAfter']);
      }
      // Well inside the per-owner read limit; a client polls every 2 s.
      await new Promise((done) => setTimeout(done, 400));
    }
    const executed = await execution;

    expect(executed.status, executed.text).toBe(200);
    expect(executed.json).toMatchObject({
      status: 'COMPLETE',
      counterexampleCount: 2,
      verification: { attempted: 30, valid: 30, passed: 30, accuracy: 1 },
    });
    const active = seen.filter((entry) => !['QUEUED', 'COMPLETE'].includes(entry.status));
    expect(active.length).toBeGreaterThan(0);
    expect(seen.map((entry) => entry.latestSeq)).toEqual(seen.map((e) => e.latestSeq).sort((a, b) => a - b));
    for (;;) {
      const page = await client.events(id, cursor);
      events.push(...(page.json['events'] as { seq: number }[]).map((event) => event.seq));
      cursor = Number(page.json['nextAfter']);
      if (page.json['hasMore'] !== true) break;
    }
    expect(events).toEqual(Array.from({ length: Number(executed.json['latestSeq']) }, (_, i) => i + 1));

    // Every submission went through the form, and the two sessions are gone.
    expect(calculationPosts()).toHaveLength(Number(executed.json['targetAttempts']));
    expect(sessions).toHaveLength(2);

    // 10% off for gold on 237.00, plus the 5.00 surcharge.
    const compared = await client.compare(id, order(237, 'gold', 'international'));
    expect(compared.status, compared.text).toBe(200);
    expect(compared.json).toMatchObject({ actualCents: 21_830, predictedCents: 21_830, differenceCents: 0, match: true });
    expect(sessions).toHaveLength(3);
    for (const session of sessions) {
      expect(session.diagnostics()).toMatchObject({ browserOpen: false, pagesOpen: 0 });
    }

    const exported = await client.export(id);
    expect(exported.status).toBe(200);
    expect(exported.json).toMatchObject({ reportAvailable: true, manualComparisons: [{ match: true }] });
    for (const text of [executed.text, exported.text, harness.logs.join('\n')]) expect(text).not.toContain(token);

    // Only the challenge page, its static assets and its quote requests were ever asked for.
    const allowed = new RegExp(`^(GET /challenge/${token}|GET /_next/static/\\S+|POST /api/challenges/${token}/calculate)$`);
    expect(target.arrived.filter((line) => !allowed.test(line))).toEqual([]);
  }, 120_000);

  it('runs a random challenge without any hidden setting reaching RuleZero', async () => {
    // A model that knows nothing: whatever the settings are, the run stays honest.
    const scripts: Scripts = {
      ...falsifyAndRevise,
      hypothesis: ({ rows }) => propose([ruleModel(null, null)], rows.slice(0, 3).map((row) => row.id)),
    };
    const { harness, client } = await serve(scripts);
    target.arrived.length = 0;
    const challenge = await client.call('POST', '/api/challenges');
    expect(challenge.status, challenge.text).toBe(201);
    expect(Object.keys(challenge.json).sort()).toEqual(['challengeUrl', 'expiresAt']);
    // Creating a challenge starts nothing and spends nothing.
    expect(target.arrived).toEqual(['POST /api/challenges/random']);
    expect(harness.requests).toHaveLength(0);
    expect(await harness.redis.keys(`${harness.prefix}doc:*`)).toEqual([]);
    expect(await harness.redis.exists(`${harness.prefix}budget`)).toBe(0);

    const url = String(challenge.json['challengeUrl']);
    const id = await client.queued(url);
    target.arrived.length = 0;
    const executed = await client.execute(id);
    expect(executed.status, executed.text).toBe(200);
    expect(executed.json['status']).toMatch(/^(COMPLETE|PARTIAL)$/);
    expect(calculationPosts().length).toBeGreaterThan(0);
    expect(target.arrived.filter((line) => /random|editor|^POST \/api\/challenges$/.test(line))).toEqual([]);

    const everything = [
      challenge.text,
      executed.text,
      (await client.events(id)).text,
      (await client.export(id)).text,
      harness.logs.join('\n'),
      harness.requests.map((request) => JSON.stringify(request.params)).join('\n'),
      JSON.stringify([...(await harness.stored())]),
    ].join('\n');
    for (const name of HIDDEN_NAMES) expect(everything, name).not.toContain(name);
    for (const request of harness.requests) expect(JSON.stringify(request.params)).not.toContain(url.split('/').at(-1));
  }, 120_000);
});
