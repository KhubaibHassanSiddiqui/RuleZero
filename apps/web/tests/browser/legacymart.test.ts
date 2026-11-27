// Integration against the real built LegacyMart (run `pnpm build` first; part of
// `pnpm test:e2e`). Test setup creates a synthetic challenge; the adapter only ever sees the
// challenge page. A recording proxy in front of the target shows every request that arrives.
// Nothing here imports target code: expected prices are worked out by hand.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer, request as forward, type Server } from 'node:http';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ExperimentRun } from '../../src/server/application/experiment-run';
import { createExperimentTools } from '../../src/server/application/experiment-tools';
import { bindLegacyMartTarget } from '../../src/server/config/targets';
import type { UiSnapshot, WorkflowMapping } from '../../src/server/domain/experiment/ui';
import { PlaywrightBrowser } from '../../src/server/infrastructure/browser/playwright-browser';
import { withBrowser } from '../../src/server/ports/browser';
import { input, model, rule, surcharge, when } from '../fakes/rule-models';

let target: ChildProcess | undefined;
let proxy: Server | undefined;
let origin = '';
let challengeUrl = '';
/** "METHOD /path" of every request the target received through the proxy. */
const arrived: string[] = [];
let targetOutput = '';

async function listen(server: Server): Promise<number> {
  await new Promise<void>((done) => server.listen(0, 'localhost', done));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

function closed(server: Server): Promise<void> {
  return new Promise((done) => {
    server.close(() => {
      done();
    });
  });
}

async function freePort(): Promise<number> {
  const probe = createServer();
  const port = await listen(probe);
  await closed(probe);
  return port;
}

beforeAll(async () => {
  const targetPort = await freePort();
  proxy = createServer((incoming, outgoing) => {
    arrived.push(`${incoming.method ?? ''} ${incoming.url ?? ''}`);
    const upstream = forward(
      { host: 'localhost', port: targetPort, path: incoming.url, method: incoming.method, headers: incoming.headers },
      (reply) => {
        outgoing.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(outgoing);
      },
    );
    upstream.on('error', () => outgoing.destroy());
    incoming.pipe(upstream);
  });
  origin = `http://localhost:${await listen(proxy)}`;

  const directory = resolve('apps/target');
  const inherited = Object.fromEntries(
    ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE'].flatMap((name) =>
      process.env[name] === undefined ? [] : [[name, process.env[name]]],
    ),
  );
  target = spawn(
    process.execPath,
    [join(directory, 'node_modules/next/dist/bin/next'), 'start', '--port', String(targetPort)],
    {
      cwd: directory,
      // Every variable the target reads is set here, so a local env file cannot supply one.
      env: {
        ...inherited,
        NODE_ENV: 'production',
        NEXT_TELEMETRY_DISABLED: '1',
        TARGET_PUBLIC_ORIGIN: origin,
        TARGET_CHALLENGE_KEY: randomBytes(32).toString('base64'),
        LITELLM_API_KEY: '',
        UPSTASH_REDIS_REST_TOKEN: '',
        KV_REST_API_TOKEN: '',
        SESSION_SIGNING_SECRET: '',
        VERCEL: '',
        VERCEL_ENV: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  for (const stream of [target.stdout, target.stderr]) {
    stream?.on('data', (chunk: Buffer) => (targetOutput += chunk.toString('utf8')));
  }

  const deadline = Date.now() + 60_000;
  for (;;) {
    const healthy = await fetch(`http://localhost:${targetPort}/api/health`).then(
      (response) => response.ok,
      () => false,
    );
    if (healthy) break;
    if (Date.now() > deadline || target.exitCode !== null) {
      throw new Error('the built target did not start; run `pnpm build` first');
    }
    await new Promise((done) => setTimeout(done, 200));
  }

  const created = await fetch(`${origin}/api/challenges`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      goldDiscountBps: 1_500,
      bulkThresholdCents: 27_500,
      bulkDiscountBps: 1_300,
      weekendGoldBonusBps: 700,
      internationalSurchargeCents: 2_300,
      internationalExcludesDiscounts: true,
      discountCapBps: 3_100,
    }),
  });
  challengeUrl = z.object({ challengeUrl: z.string() }).parse(await created.json()).challengeUrl;
  arrived.length = 0;
}, 90_000);

afterAll(async () => {
  target?.kill();
  proxy?.closeAllConnections();
  if (proxy) await closed(proxy);
});

/** The mapping a test supplies, by looking at the discovered labels as an agent would. */
function mappingFor(snapshot: UiSnapshot): WorkflowMapping {
  const id = (list: { id: string; label: string }[], label: string): string => {
    const match = list.find((entry) => entry.label === label);
    if (!match) throw new Error(`no control labelled ${label}`);
    return match.id;
  };
  return {
    amountCents: id(snapshot.fields, 'Cart amount (USD)'),
    membership: id(snapshot.fields, 'Membership'),
    region: id(snapshot.fields, 'Region'),
    weekend: id(snapshot.fields, 'Weekend order'),
    actionId: id(snapshot.actions, 'Calculate quote'),
    outputId: id(snapshot.outputs, 'Final price'),
  };
}

const dollars = (amount: number, patch: Parameters<typeof input>[0] = {}) =>
  input({ amountCents: amount * 100, ...patch });

const gold = { membership: 'gold', weekend: true } as const;

/** Prices worked out by hand: 15 + 13 + 7 = 35%, capped at 31%; abroad no discount, +$23. */
const EXPERIMENTS = [
  { row: dollars(300, gold), cents: 20_700 },
  { row: dollars(300, { ...gold, region: 'international' }), cents: 32_300 },
  { row: dollars(274), cents: 27_400 },
  { row: dollars(275), cents: 23_925 },
  { row: dollars(317, gold), cents: 21_873 },
  { row: dollars(100, { membership: 'gold' }), cents: 8_500 },
  { row: dollars(100, gold), cents: 7_800 },
  { row: dollars(500, { region: 'international' }), cents: 52_300 },
  // Another input with the same price as the third.
  { row: dollars(251, { region: 'international' }), cents: 27_400 },
];

const domestic = when.region('domestic');
/** Test-supplied candidate: the regional exclusion is written with predicates. */
const candidate = model({
  discountRules: [
    rule('member', [when.gold, domestic], 1_500),
    rule('volume', [when.amount('gte', 27_500), domestic], 1_300),
    rule('offpeak', [when.gold, when.weekend(true), domestic], 700),
  ],
  surchargeRules: [surcharge('abroad', [when.region('international')], 2_300)],
  discountCapBps: 3_100,
});
/** The same without the cap: wrong exactly where three discounts stack. */
const uncapped = model({
  discountRules: [...candidate.discountRules],
  surchargeRules: [...candidate.surchargeRules],
});

describe('experiments on the built LegacyMart through its visible UI', () => {
  it('observes real prices and scores test-supplied candidates against them', async () => {
    const reference = bindLegacyMartTarget(challengeUrl, origin, false);
    const session = new PlaywrightBrowser({ target: reference, phase: 'TRAIN' });
    const run = new ExperimentRun();
    const startedAt = Date.now();

    await withBrowser(session, async (browser) => {
      const tools = createExperimentTools(run, browser);
      const signal = AbortSignal.timeout(90_000);
      const inspected = await tools.inspectUi(signal);
      if (!inspected.ok) throw new Error(inspected.error.code);
      expect(inspected.value).toMatchObject({
        fields: [
          { id: 'F1', label: 'Cart amount (USD)', type: 'number', min: 1, max: 500, step: 1 },
          { id: 'F2', label: 'Membership', type: 'select', options: ['standard', 'gold'] },
          { id: 'F3', label: 'Region', type: 'select', options: ['domestic', 'international'] },
          { id: 'F4', label: 'Weekend order', type: 'checkbox' },
        ],
        actions: [{ id: 'A1', label: 'Calculate quote' }],
        outputs: [{ id: 'O1', label: 'Final price' }],
      });
      expect(await tools.selectMapping(mappingFor(inspected.value))).toMatchObject({ ok: true });

      const report = await tools.proposeBatch(
        { inputs: EXPERIMENTS.map((experiment) => experiment.row), purpose: 'anchor comparisons' },
        signal,
      );
      expect(report).toMatchObject({ ok: true, value: { status: 'COMPLETED', attemptsUsed: 9 } });
      expect(tools.trainingEvidence().map((o) => o.actualCents)).toEqual(EXPERIMENTS.map((e) => e.cents));

      const ids = tools.trainingEvidence().map((observation) => observation.id);
      const ranking = tools.evaluateCandidates([
        { model: uncapped, evidenceIds: ids },
        { model: candidate, evidenceIds: ids },
      ]);
      if (!ranking.ok) throw new Error(ranking.error.code);
      expect(ranking.value.ranked.map((entry) => entry.proposalIndex)).toEqual([1, 0]);
      expect(ranking.value.ranked[0]?.score).toMatchObject({ exactMatches: 9, total: 9, mismatches: [] });
      // $300: 35% gives 19,500 against 20,700. $317: 35% gives 20,605 against 21,873.
      expect(ranking.value.ranked[1]?.score.mismatches.map((m) => m.differenceCents)).toEqual([-1_200, -1_268]);
      expect(tools.unseenInputs()).toHaveLength(4_000 - 9);

      const text = JSON.stringify([inspected.value, report, ranking, run.evidence.records(), session.diagnostics()]);
      const token = challengeUrl.slice(`${origin}/challenge/`.length);
      expect(token.length).toBeGreaterThan(50);
      // Compared as booleans: a failing assertion must not print the token into test output.
      const leaked = [token, origin, '/challenge/', 'goldDiscountBps', '<'].map((part) => text.includes(part));
      expect(leaked).toEqual([false, false, false, false, false]);
      expect(targetOutput.includes(token)).toBe(false);
    });

    expect(session.diagnostics()).toMatchObject({ browserOpen: false, redirectsDenied: 0, launches: 1 });
    // Timings and counts only; useful evidence, and nothing here can identify the challenge.
    process.stdout.write(
      `LegacyMart timings: session ${Date.now() - startedAt} ms, observation ms ${run.evidence
        .observations()
        .map((observation) => observation.durationMs)
        .join(', ')}; blocked requests ${session.diagnostics().blockedRequests}\n`,
    );
    // Server side: the page, its static assets and nine calculations of this challenge only.
    const token = new URL(challengeUrl).pathname.slice('/challenge/'.length);
    const received = arrived.map((entry) => entry.replaceAll(token, '{token}'));
    const page = 'GET /challenge/{token}';
    const calculate = 'POST /api/challenges/{token}/calculate';
    expect(received.filter((entry) => entry === page)).toHaveLength(1);
    expect(received.filter((entry) => entry === calculate)).toHaveLength(9);
    expect(
      received.filter((entry) => entry !== page && entry !== calculate && !entry.startsWith('GET /_next/static/')),
    ).toEqual([]);
  }, 120_000);

  it('reports an unusable challenge link without leaking it', async () => {
    const reference = bindLegacyMartTarget(`${origin}/challenge/unknown-token`, origin, false);
    const session = new PlaywrightBrowser({ target: reference, phase: 'TRAIN' });
    const failure = await withBrowser(session, (browser) =>
      browser.inspect(AbortSignal.timeout(30_000)).catch((error: unknown) => error),
    );
    expect(failure).toMatchObject({ code: 'TARGET_UNSUPPORTED', stage: 'navigation' });
    expect(String(failure)).not.toContain('unknown-token');
  }, 60_000);
});
