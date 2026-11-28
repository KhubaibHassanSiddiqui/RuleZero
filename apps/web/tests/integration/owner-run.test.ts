// The temporary owner entry point and its client, offline: real handler, policy, ledger scripts
// (emulated Redis), orchestrator and script; scripted gateway and in-memory target.
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handleOwnerRun } from '../../src/server/infrastructure/owner-run/handler';
import type { EnvSource } from '../../src/server/config/env';
import { listModelIds } from '../../src/server/infrastructure/model/litellm-gateway';
import { GATEWAY_BASE_URL } from '../../src/server/config/env';
import {
  call,
  challenge,
  fakeDependencies,
  ledgerKeys,
  ownerEnv,
  redis,
  RUN_ID,
  type Fakes,
} from '../fakes/owner-run-harness';
import { mapControls } from '../fakes/scripted-agents';
import { tableTarget } from '../fakes/table-browser';

beforeEach(async () => {
  await redis.flushall();
});

const link = challenge();
const run = { action: 'run', challengeUrl: link.url };
const preflight = { action: 'preflight', challengeUrl: link.url };
const budget = (field: string) => redis.hget(ledgerKeys.budget, field);

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

describe('the gate', () => {
  it.each([
    ['by default, with no owner values', { OWNER_RUN_ID: undefined, OWNER_RUN_TOKEN: undefined }],
    ['with only the run ID', { OWNER_RUN_TOKEN: undefined }],
    ['with a short token', { OWNER_RUN_TOKEN: 'short' }],
    ['on a preview', { VERCEL_ENV: 'preview' }],
    ['once runs are unpaused', { RUNS_PAUSED: 'false' }],
  ])('is closed %s, whatever the caller sends', async (_label, overrides) => {
    const source = ownerEnv(overrides);
    const fakes = fakeDependencies();
    for (const body of [preflight, run, { action: 'cancel' }]) {
      const response = await call(source, fakes, body, `Bearer ${source['OWNER_RUN_TOKEN'] ?? 'x'.repeat(40)}`);
      expect([response.status, await response.text()]).toEqual([404, '']);
    }
    expect([fakes.completions, fakes.logs, fakes.listed, fakes.target.opened]).toEqual([[], [], 0, []]);
    expect(await redis.keys('*')).toEqual([]);
  });

  it.each([null, '', 'Bearer ', `Bearer ${'x'.repeat(43)}`, 'x'.repeat(43)])(
    'answers 404 to the authorization %j',
    async (authorization) => {
      const response = await call(ownerEnv(), fakeDependencies(), run, authorization);
      expect([response.status, await response.text()]).toEqual([404, '']);
    },
  );

  it.each([
    ['no body', ''],
    ['not JSON', '{'],
    ['an unknown action', { action: 'smoke' }],
    ['an extra key', { ...run, model: 'claude-sonnet-5-5' }],
    ['a run without a challenge', { action: 'run' }],
    ['a cancel with a challenge', { action: 'cancel', challengeUrl: link.url }],
    ['an oversized body', { action: 'run', challengeUrl: 'x'.repeat(20_000) }],
  ])('refuses %s without doing anything', async (_label, body) => {
    const fakes = fakeDependencies();
    const response = await call(ownerEnv(), fakes, body);
    expect(response.status).toBe(400);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(fakes.target.opened).toEqual([]);
    expect(await redis.keys('*')).toEqual([]);
  });

  it.each([
    'https://attacker.example/challenge/abcdefghijklmnop',
    'http://localhost:3001/editor',
    'http://localhost:3001/challenge/abc?x=1',
  ])('refuses the target %s before admission, without echoing it', async (challengeUrl) => {
    const fakes = fakeDependencies();
    const response = await call(ownerEnv(), fakes, { action: 'run', challengeUrl });
    expect(response.status).toBe(400);
    expect(await json(response)).toEqual({ code: 'INVALID_TARGET' });
    expect(fakes.logs.join()).not.toContain('abc');
    expect(await redis.keys('*')).toEqual([]);
  });
});

describe('preflight', () => {
  it('reports readiness without a completion, a submission or a single write', async () => {
    const fakes = fakeDependencies();
    const source = ownerEnv();
    const body = await json(await call(source, fakes, preflight));
    expect(body).toEqual({
      ready: true,
      checks: {
        policy: true,
        gatewayListsBothModels: true,
        storageReachable: true,
        pauseFlagClear: true,
        noActiveLease: true,
        approvalUnused: true,
        envelopeFits: true,
        targetInspected: true,
        diagnosticsDisabled: true,
      },
      blockers: [],
      controls: { fields: 4, actions: 1, outputs: 1 },
      targetCode: null,
    });
    expect(fakes.completions).toEqual([]);
    expect(fakes.target.submitted).toEqual([]);
    expect(fakes.target.closed).toEqual(['TRAIN']);
    expect(await redis.keys('*')).toEqual([]);
  });

  const failing = async (
    setup: () => Promise<unknown>,
    check: string,
    env: Record<string, string | undefined> = {},
    fakes: Fakes = fakeDependencies(),
  ) => {
    await setup();
    const body = await json(await call(ownerEnv(env), fakes, preflight));
    expect(body['ready']).toBe(false);
    expect(body['checks']).toMatchObject({ [check]: false });
    expect(JSON.stringify(body)).not.toContain(link.token);
    expect(fakes.completions).toEqual([]);
    return body;
  };

  it('is not ready when the Redis pause flag is set', () =>
    failing(() => redis.set(ledgerKeys.paused, '1'), 'pauseFlagClear'));
  it('is not ready while a lease is held', () => failing(() => redis.set(ledgerKeys.active, 'x'), 'noActiveLease'));
  it('is not ready once the approval was used', () =>
    failing(() => redis.set(ledgerKeys.ownerClaim(RUN_ID), 'x'), 'approvalUnused'));

  it('is not ready when an envelope no longer fits, and reveals no counter', async () => {
    const body = await failing(() => redis.hset(ledgerKeys.budget, 'calls_development', '47'), 'envelopeFits');
    expect(JSON.stringify(body)).not.toContain('47');
  });

  it('is not ready without the budget caps, naming only the setting', async () => {
    const body = await failing(() => Promise.resolve(), 'policy', { DEV_MAX_MODEL_CALLS: undefined });
    expect(body['blockers']).toEqual(['DEV_MAX_MODEL_CALLS missing']);
  });

  it('is not ready with too little time for inference, in the judging phase or with diagnostics on', async () => {
    await failing(() => Promise.resolve(), 'policy', { MAX_RUN_DURATION_MS: '30000' });
    await failing(() => Promise.resolve(), 'policy', { BUDGET_PHASE: 'judging' });
    await failing(() => Promise.resolve(), 'diagnosticsDisabled', { SPIKE_TOKEN: 'x'.repeat(32) });
  });

  it('is not ready when a model is missing from the list or the target cannot be inspected', async () => {
    await failing(() => Promise.resolve(), 'gatewayListsBothModels', {}, fakeDependencies({ models: ['claude-haiku'] }));
    const broken = tableTarget();
    const fakes = fakeDependencies({ target: broken });
    fakes.dependencies.browser = (_target, phase) => ({
      ...broken.create(phase),
      inspect: () => Promise.reject(new Error(`cannot open ${link.url}`)),
    });
    const body = await failing(() => Promise.resolve(), 'targetInspected', {}, fakes);
    expect(body['targetCode']).toBe('INTERNAL');
    expect(broken.closed).toEqual(['TRAIN']);
  });

  it('lists models with one GET and no completion through the real SDK', async () => {
    const requests: string[] = [];
    const ids = await listModelIds(
      { LITELLM_API_KEY: 'fake-key', LITELLM_BASE_URL: GATEWAY_BASE_URL },
      new AbortController().signal,
      (url, init) => {
        requests.push(`${init?.method ?? ''} ${url instanceof Request ? url.url : url.toString()}`);
        return Promise.resolve(Response.json({ object: 'list', data: [{ id: 'claude-haiku', object: 'model' }] }));
      },
    );
    expect(ids).toEqual(['claude-haiku']);
    expect(requests).toEqual([`GET ${GATEWAY_BASE_URL}/models`]);
  });
});

describe('the run', () => {
  it('runs once under the approval, returns the evidence and returns unused calls', async () => {
    const fakes = fakeDependencies();
    const source = ownerEnv();
    const response = await call(source, fakes, run);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({
      report: { runId: RUN_ID, status: 'COMPLETE', verification: { summary: { valid: 30, passed: 30 } } },
      run: { phase: 'development', mode: 'conservative-call-cap', envelope: { calls: 12, tokens: 40_000 } },
      ledger: { finalize: 'OK' },
    });
    expect(fakes.completions).toHaveLength(7);
    expect(await budget('calls_development')).toBe('7');
    expect(await redis.exists(ledgerKeys.active)).toBe(0);
    const [entry] = fakes.logs;
    expect(fakes.logs).toHaveLength(1);
    expect(JSON.parse(entry ?? '{}')).toMatchObject({
      event: 'owner_run',
      action: 'run',
      outcome: 'completed',
      status: 'COMPLETE',
      calls: 7,
      holdoutValid: 30,
      finalize: 'OK',
    });
    for (const secret of [link.token, link.url, source['OWNER_RUN_TOKEN'] ?? 'x', 'localhost:3001']) {
      expect(text).not.toContain(secret);
      expect(fakes.logs.join()).not.toContain(secret);
      expect(JSON.stringify(fakes.completions)).not.toContain(secret);
    }
    expect(fakes.logs.join()).not.toMatch(/cost|777/i);

    // The same approval can never start again, and a second request sends nothing.
    await redis.del(ledgerKeys.run(RUN_ID));
    const again = await call(source, fakes, run);
    expect([again.status, await json(again)]).toEqual([409, { code: 'APPROVAL_USED' }]);
    expect(fakes.completions).toHaveLength(7);
    expect(await budget('calls_development')).toBe('7');
  });

  it('starts only one of two simultaneous requests', async () => {
    const fakes = fakeDependencies();
    const source = ownerEnv();
    const statuses = (await Promise.all([call(source, fakes, run), call(source, fakes, run)])).map((r) => r.status);
    expect(statuses.sort()).toEqual([200, 409]);
    expect(await budget('calls_development')).toBe('7');
  });

  it('does not start, or consume the approval, while the Redis pause flag is set', async () => {
    const fakes = fakeDependencies();
    await redis.set(ledgerKeys.paused, '1');
    const response = await call(ownerEnv(), fakes, run);
    expect([response.status, await json(response)]).toEqual([409, { code: 'PAUSED' }]);
    expect(fakes.completions).toEqual([]);
    expect(await redis.exists(ledgerKeys.ownerClaim(RUN_ID))).toBe(0);
  });

  it('does not start without a complete policy', async () => {
    const fakes = fakeDependencies();
    const response = await call(ownerEnv({ GLOBAL_MAX_MODEL_CALLS: undefined }), fakes, run);
    expect(await json(response)).toEqual({ code: 'BLOCKED', blockers: ['GLOBAL_MAX_MODEL_CALLS missing'] });
    expect(await redis.keys('*')).toEqual([]);
  });

  it('finalizes after an unexpected failure and leaks nothing from its message', async () => {
    const fakes = fakeDependencies();
    fakes.dependencies.browser = () => {
      throw new TypeError(`failed on ${link.url}`);
    };
    const response = await call(ownerEnv(), fakes, run);
    expect([response.status, await json(response)]).toEqual([500, { code: 'INTERNAL', finalize: 'OK' }]);
    expect(await budget('calls_development')).toBe('0');
    expect(await redis.exists(ledgerKeys.active)).toBe(0);
    expect(fakes.logs.join()).toContain('TypeError');
    expect(fakes.logs.join()).not.toContain(link.token);
  });

  it('withholds a whole reply that would carry the challenge token', async () => {
    // A hostile model echoing the token; the real model is never given it.
    const fakes = fakeDependencies({
      scripts: {
        discovery: (request) => mapControls(request).replace('"discovery step"', JSON.stringify(link.token)),
      },
    });
    const response = await call(ownerEnv(), fakes, run);
    const text = await response.text();
    expect(response.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ code: 'LEAK_GUARD', finalize: 'OK' });
    expect(fakes.logs.join()).not.toContain(link.token);
  });

  it('can be cancelled from another request: no later call is dispatched', async () => {
    const source = ownerEnv();
    let cancelled = '';
    const fakes: Fakes = fakeDependencies({
      scripts: {
        discovery: async (request) => {
          cancelled = String((await json(await call(source, fakes, { action: 'cancel' })))['outcome']);
          return mapControls(request);
        },
      },
    });
    const body = (await json(await call(source, fakes, run))) as { report: { errorCode: string; status: string } };
    expect(cancelled).toBe('OK');
    expect(body.report).toMatchObject({ status: 'FAILED', errorCode: 'CANCELLED' });
    expect(fakes.completions).toHaveLength(1);
    expect(await budget('calls_development')).toBe('1');
  });

  it('reports a cancel for a run that does not exist', async () => {
    expect(await json(await call(ownerEnv(), fakeDependencies(), { action: 'cancel' }))).toEqual({
      outcome: 'UNKNOWN_RUN',
    });
  });
});

describe('the owner script', () => {
  let server: Server;
  let origin = '';
  let source: EnvSource = {};
  let fakes: Fakes;
  let output = '';
  /** Replaces the handler's reply, to test what the client does with a bad one. */
  let override: ((authorization: string) => Response) | null = null;

  beforeAll(async () => {
    server = createServer((incoming, outgoing) => {
      void (async () => {
        let body = '';
        for await (const chunk of incoming) body += String(chunk);
        const authorization = incoming.headers.authorization ?? '';
        let response: Response;
        if (incoming.url === '/api/health') response = Response.json({ status: 'ok', paused: true });
        else if (override) response = override(authorization);
        else {
          response = await handleOwnerRun(
            new Request(`http://localhost${incoming.url ?? ''}`, {
              method: 'POST',
              headers: { authorization },
              body,
            }),
            source,
            fakes.dependencies,
          );
        }
        outgoing.writeHead(response.status, Object.fromEntries(response.headers));
        outgoing.end(Buffer.from(await response.arrayBuffer()));
      })().catch(() => outgoing.destroy());
    });
    await new Promise<void>((done) => server.listen(0, 'localhost', done));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    origin = `http://localhost:${address.port}`;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });
  beforeEach(() => {
    source = ownerEnv();
    fakes = fakeDependencies();
    override = null;
    output = mkdtempSync(join(tmpdir(), 'rz-owner-'));
  });
  afterEach(() => {
    rmSync(output, { recursive: true, force: true });
  });

  function script(action: string, lines: string[], env: Record<string, string> = {}) {
    return new Promise<{ code: number | null; text: string }>((done) => {
      const child = spawn(process.execPath, [resolve('scripts/smoke/owner-run.mjs'), action], {
        // Only what node needs to start, so nothing from this shell reaches the script.
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          NODE_ENV: 'test',
          PATH: process.env['PATH'] ?? '',
          SystemRoot: process.env['SystemRoot'] ?? '',
          OWNER_RUN_ORIGIN: origin,
          OWNER_RUN_OUTPUT_DIR: output,
          ...env,
        },
      });
      let text = '';
      for (const stream of [child.stdout, child.stderr]) {
        stream.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
      }
      child.on('close', (code) => {
        done({ code, text });
      });
      child.stdin.end(lines.join('\n'));
    });
  }

  const token = () => source['OWNER_RUN_TOKEN'] ?? '';
  const noSecrets = (text: string) => {
    for (const secret of [token(), link.token, link.url]) expect(text).not.toContain(secret);
  };

  it('runs preflight and the paid run, printing no secret and no cost', async () => {
    const ready = await script('preflight', [token(), link.url]);
    expect(ready.text).toContain('owner-run preflight: READY');
    expect(ready.code).toBe(0);
    noSecrets(ready.text);

    const result = await script('run', [token(), link.url, 'RUN']);
    expect(result.code).toBe(0);
    noSecrets(result.text);
    expect(result.text).toContain('status: COMPLETE');
    expect(result.text).not.toMatch(/microUsd|0\.000777|\b777\b/);
    expect(result.text.match(/^PASS/gm)).toHaveLength(6);
    // A rehearsal can never claim to be the hosted run.
    expect(result.text).toContain('FAIL  4d. this was the hosted app');

    const files = readdirSync(output).sort();
    expect(files.map((name) => name.replace(/^.*-\d+-/, ''))).toEqual(['evidence.json', 'private-cost.json']);
    const [evidence = '', costs = ''] = files.map((name) => readFileSync(join(output, name), 'utf8'));
    noSecrets(evidence);
    noSecrets(costs);
    expect(evidence).toContain('"cost": "withheld"');
    expect(evidence).toContain('"costMicrousd": "withheld"');
    expect(evidence).not.toMatch(/"microUsd"|\b777\b|\b5439\b/);
    expect(JSON.parse(costs)).toMatchObject({ sumOfKnownMicroUsd: 7 * 777, dispatchesWithUnknownCost: 0 });
  }, 60_000);

  it('sends nothing unless the paid run is confirmed', async () => {
    const result = await script('run', [token(), link.url, 'run']);
    expect(result).toMatchObject({ code: 1 });
    expect(result.text).toContain('not confirmed');
    expect(fakes.completions).toEqual([]);
    expect(await redis.keys('*')).toEqual([]);
  });

  it('writes nothing when a reply carries the token', async () => {
    override = (authorization) => Response.json({ echo: authorization });
    const result = await script('run', [token(), link.url, 'RUN']);
    expect(result.code).toBe(1);
    expect(result.text).toContain('leak check failed');
    noSecrets(result.text);
    expect(readdirSync(output)).toEqual([]);
  });

  it('proves a closed route only when all three actions are 404 and empty', async () => {
    const used = token();
    const open = await script('closed', [used]);
    expect(open.code).toBe(1);
    source = ownerEnv({ OWNER_RUN_ID: undefined, OWNER_RUN_TOKEN: undefined });
    const closed = await script('closed', [used]);
    expect(closed.text).toContain('4 passed, 0 failed');
    expect(closed.code).toBe(0);
    expect(closed.text).not.toContain(used);
  });

  it.each([
    ['any other host', { OWNER_RUN_ORIGIN: 'https://attacker.example' }, 'may only be a localhost origin'],
    ['piped input for the hosted app', { OWNER_RUN_ORIGIN: 'https://rulezero-web.vercel.app' }, 'in your own terminal'],
  ])('refuses %s', async (_label, env, message) => {
    const result = await script('preflight', ['x'.repeat(43), link.url], env);
    expect(result.code).toBe(1);
    expect(result.text).toContain(message);
  });

  it('refuses a malformed token without printing it', async () => {
    const result = await script('preflight', ['not a token SECRET', link.url]);
    expect(result.code).toBe(1);
    expect(result.text).not.toContain('SECRET');
  });
});
