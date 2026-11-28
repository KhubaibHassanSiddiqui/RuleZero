// Reserve, dispatch, settle with the real adapter, policy and ledger scripts; only the transport
// is fake. No model or hosted Redis is contacted.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openPaidRun, reportedTokens } from '../../src/server/application/budgeted-model';
import { parseOwnerRunEnv, parseWebEnv } from '../../src/server/config/env';
import { INPUT_TOKEN_OVERHEAD } from '../../src/server/config/models';
import { ownerRunPolicy, paidPolicy, type PaidPolicy } from '../../src/server/config/paid-policy';
import { createModelPort, type CreateCompletion } from '../../src/server/infrastructure/model/litellm-gateway';
import { contestKeyPrefix, createRunLedger } from '../../src/server/infrastructure/redis/run-ledger';
import type { ScriptRunner } from '../../src/server/ports/script-runner';
import { memoryRedis } from '../fakes/memory-redis';
import { fakeWebEnv } from '../fakes/web-env';

const { redis, runner } = memoryRedis();

function policyFor(overrides: Record<string, string> = {}): PaidPolicy {
  const env = parseWebEnv(
    fakeWebEnv({
      RUNS_PAUSED: 'false',
      BUDGET_ENFORCEMENT_MODE: 'conservative-call-cap',
      GLOBAL_MAX_MODEL_CALLS: '178',
      DEV_MAX_MODEL_CALLS: '58',
      JUDGING_MAX_MODEL_CALLS: '120',
      ...overrides,
    }),
  );
  if (!env.ok) throw new Error(env.invalid.join());
  const result = paidPolicy(env.config);
  if (!result.ok) throw new Error(result.blockers.join());
  return result.policy;
}

/** Obviously invented rates, for arithmetic only. */
const PRICED = {
  BUDGET_ENFORCEMENT_MODE: 'verified-price',
  SONNET_INPUT_USD_PER_MILLION: '10',
  SONNET_OUTPUT_USD_PER_MILLION: '20',
  HAIKU_INPUT_USD_PER_MILLION: '1',
  HAIKU_OUTPUT_USD_PER_MILLION: '2',
};

const answer = (usage: object | undefined, headers: Record<string, string> = {}, finish = 'stop') =>
  new Response(JSON.stringify({ choices: [{ finish_reason: finish, message: { content: '{}' } }], usage }), { headers });

const USAGE = { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 };
const messages = [{ role: 'user' as const, content: 'synthetic' }];
const live = () => new AbortController().signal;

interface Options {
  policy?: PaidPolicy;
  transport?: CreateCompletion;
  storage?: ScriptRunner;
}

async function open(options: Options = {}) {
  const policy = options.policy ?? policyFor();
  const ledger = createRunLedger(options.storage ?? runner, contestKeyPrefix('test-contest'));
  const transport = vi.fn<CreateCompletion>(options.transport ?? (() => Promise.resolve(answer(USAGE))));
  let nextId = 0;
  const result = await openPaidRun({
    runId: 'run-1',
    policy,
    ledger,
    model: createModelPort(transport, { permits: ledger }),
    newId: () => `call-${(nextId += 1)}`,
  });
  if (!result.ok) throw new Error(result.refusal);
  const run = result.run;
  const record = (field: string) => redis.hget(ledger.keys.run('run-1'), field);
  const budget = (field: string) => redis.hget(ledger.keys.budget, field);
  return { policy, ledger, transport, run, record, budget };
}

beforeEach(async () => {
  await redis.flushall();
});

describe('a paid run', () => {
  it('reserves before it dispatches, then settles the reported tokens', async () => {
    const order: string[] = [];
    const context = await open({
      transport: async () => {
        order.push(`dispatch with ${(await redis.hget(context.ledger.keys.run('run-1'), 'used_calls')) ?? 'none'} used`);
        return answer(USAGE);
      },
    });
    const call = await context.run.complete('discovery', messages, live());
    expect(order).toEqual(['dispatch with 1 used']);
    expect(call).toMatchObject({ status: 'DISPATCHED', settlement: 'OK', result: { ok: true, correlationId: 'call-1' } });
    if (call.status !== 'DISPATCHED') throw new Error('refused');
    expect(call.tokenBound).toBe(call.requestBytes + INPUT_TOKEN_OVERHEAD + 500);
    expect(await context.record('tokens')).toBe('150');
    expect(context.run.stopReason).toBeNull();
  });

  it('charges the envelope at admission and returns only unreserved calls at the end', async () => {
    const { run, budget } = await open();
    expect(await budget('calls_total')).toBe('12');
    await run.complete('discovery', messages, live());
    expect(await run.finalize()).toBe('OK');
    expect(await budget('calls_total')).toBe('1');
    expect(await run.finalize()).toBe('LEASE_LOST');
    expect(await budget('calls_total')).toBe('1');
    expect(await run.complete('discovery', messages, live())).toEqual({ status: 'REFUSED', refusal: 'SESSION_STOPPED' });
  });

  it('allows twelve dispatches and no thirteenth', async () => {
    const { run, transport } = await open();
    for (let i = 0; i < 12; i += 1) {
      expect(await run.complete('discovery', messages, live())).toMatchObject({ status: 'DISPATCHED' });
    }
    expect(await run.complete('discovery', messages, live())).toEqual({ status: 'REFUSED', refusal: 'RUN_CAP' });
    expect(transport).toHaveBeenCalledTimes(12);
  });

  it('refuses a call whose conservative bound no longer fits the token allowance', async () => {
    const policy = policyFor({ MAX_RUN_TOKENS: '2000' });
    const { run, transport, record } = await open({ policy });
    const refused = await run.complete('hypothesis', [{ role: 'user', content: 'x'.repeat(1_000) }], live());
    expect(refused).toEqual({ status: 'REFUSED', refusal: 'TOKEN_CAP' });
    // A smaller request still fits.
    expect(await run.complete('discovery', messages, live())).toMatchObject({ status: 'DISPATCHED' });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(await record('used_calls')).toBe('1');
  });

  it.each([
    ['a server error', () => Promise.reject(new Error('down'))],
    ['no usage', () => Promise.resolve(answer(undefined))],
    ['partial usage', () => Promise.resolve(answer({ total_tokens: 5 }))],
  ])('keeps the whole bound charged after %s, and does not retry', async (_label, transport) => {
    const context = await open({ transport });
    const call = await context.run.complete('discovery', messages, live());
    if (call.status !== 'DISPATCHED') throw new Error('refused');
    expect(await context.record('tokens')).toBe(String(call.tokenBound));
    expect(await context.record('used_calls')).toBe('1');
    expect(context.transport).toHaveBeenCalledTimes(1);
  });

  it('settles the usage of a rejected reply', async () => {
    const { run, record } = await open({ transport: () => Promise.resolve(answer(USAGE, {}, 'length')) });
    expect(await run.complete('discovery', messages, live())).toMatchObject({ result: { code: 'MODEL_TRUNCATED' } });
    expect(await record('tokens')).toBe('150');
  });

  it('records usage above the bound and stops dispatching', async () => {
    const huge = { prompt_tokens: 41_000, completion_tokens: 500, total_tokens: 41_500 };
    const { run, record, transport } = await open({ transport: () => Promise.resolve(answer(huge)) });
    expect(await run.complete('discovery', messages, live())).toMatchObject({ settlement: 'OVERAGE' });
    expect(await record('tokens')).toBe('41500');
    expect(run.stopReason).toBe('settlement OVERAGE');
    expect(await run.complete('discovery', messages, live())).toEqual({ status: 'REFUSED', refusal: 'SESSION_STOPPED' });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('stops after an authentication failure', async () => {
    const OpenAI = (await import('openai')).default;
    const { run } = await open({
      transport: () => Promise.reject(new OpenAI.APIError(401, undefined, 'x', undefined)),
    });
    await run.complete('discovery', messages, live());
    expect(run.stopReason).toBe('MODEL_AUTH');
  });

  it('stops, with the charge kept, when settlement cannot be stored', async () => {
    let dispatched = false;
    const { run, record } = await open({
      storage: {
        run: (script, keys, args) =>
          dispatched ? Promise.reject(new Error('down')) : runner.run(script, keys, args),
      },
      transport: () => {
        dispatched = true;
        return Promise.resolve(answer(USAGE));
      },
    });
    const call = await run.complete('discovery', messages, live());
    expect(call).toMatchObject({ settlement: 'STORAGE_UNAVAILABLE' });
    expect(run.stopReason).toBe('settlement STORAGE_UNAVAILABLE');
    expect(await record('used_calls')).toBe('1');
    if (call.status === 'DISPATCHED') expect(await record('tokens')).toBe(String(call.tokenBound));
  });

  it('sends nothing when the reservation cannot be stored', async () => {
    let down = false;
    const { run, transport } = await open({
      storage: { run: (script, keys, args) => (down ? Promise.reject(new Error('down')) : runner.run(script, keys, args)) },
    });
    down = true;
    expect(await run.complete('discovery', messages, live())).toEqual({
      status: 'REFUSED',
      refusal: 'STORAGE_UNAVAILABLE',
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it('sends nothing once paused in Redis', async () => {
    const { run, ledger, transport } = await open();
    await redis.set(ledger.keys.paused, '1');
    expect(await run.complete('discovery', messages, live())).toEqual({ status: 'REFUSED', refusal: 'PAUSED' });
    expect(transport).not.toHaveBeenCalled();
  });

  it('sends nothing after cancellation, an aborted signal or an oversized context', async () => {
    const { run, transport, record } = await open();
    expect(await run.complete('discovery', messages, AbortSignal.abort())).toEqual({
      status: 'REFUSED',
      refusal: 'CANCELLED',
    });
    const huge = [{ role: 'user' as const, content: 'x'.repeat(10_000) }];
    expect(await run.complete('discovery', huge, live())).toEqual({ status: 'REFUSED', refusal: 'REQUEST_TOO_LARGE' });
    expect(await record('used_calls')).toBe('0');
    expect(await run.cancel()).toBe('OK');
    expect(await run.complete('discovery', messages, live())).toEqual({ status: 'REFUSED', refusal: 'SESSION_STOPPED' });
    expect(transport).not.toHaveBeenCalled();
  });

  it('makes one dispatch at a time', async () => {
    const { run, transport } = await open();
    const results = await Promise.all([
      run.complete('discovery', messages, live()),
      run.complete('discovery', messages, live()),
    ]);
    expect(results.map((r) => r.status)).toEqual(['DISPATCHED', 'REFUSED']);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('does not open while another run holds the lease or the phase cannot fit an envelope', async () => {
    const { ledger } = await open();
    const second = { runId: 'run-2', ledger, model: createModelPort(() => Promise.reject(new Error()), { permits: ledger }) };
    expect(await openPaidRun({ ...second, policy: policyFor() })).toEqual({ ok: false, refusal: 'BUSY' });
    await redis.del(ledger.keys.active);
    const tight = policyFor({ DEV_MAX_MODEL_CALLS: '23' });
    expect(await openPaidRun({ ...second, policy: tight })).toEqual({ ok: false, refusal: 'PHASE_CAP' });
  });

  it('opens the owner run once, for the approved ID only, while runs stay paused', async () => {
    const env = parseWebEnv(
      fakeWebEnv({
        BUDGET_ENFORCEMENT_MODE: 'conservative-call-cap',
        GLOBAL_MAX_MODEL_CALLS: '178',
        DEV_MAX_MODEL_CALLS: '58',
        JUDGING_MAX_MODEL_CALLS: '120',
      }),
    );
    const approval = parseOwnerRunEnv({
      OWNER_RUN_ID: '3f1c2a9e-8b47-4d16-a0c5-7e2f9b6d4a31',
      OWNER_RUN_TOKEN: 'x'.repeat(32),
    });
    if (!env.ok || !approval) throw new Error('setup');
    expect(env.config.RUNS_PAUSED).toBe(true);
    const result = ownerRunPolicy(env.config, approval);
    if (!result.ok) throw new Error(result.blockers.join());

    const ledger = createRunLedger(runner, contestKeyPrefix('test-contest'));
    const model = createModelPort(() => Promise.resolve(answer(USAGE)), { permits: ledger });
    const start = (runId: string) => openPaidRun({ runId, policy: result.policy, ledger, model });
    expect(await start('another-run')).toEqual({ ok: false, refusal: 'RUN_ID_NOT_APPROVED' });
    expect(await redis.keys('*')).toEqual([]);

    const first = await start(approval.runId);
    if (!first.ok) throw new Error(first.refusal);
    expect(await first.run.complete('discovery', messages, live())).toMatchObject({ settlement: 'OK' });
    await first.run.finalize();
    // Even after the run record is gone, the same approval cannot start a second run.
    await redis.del(ledger.keys.run(approval.runId));
    expect(await start(approval.runId)).toEqual({ ok: false, refusal: 'APPROVAL_USED' });
  });

  it('charges verified-price cost, and pauses when the gateway reports more than was reserved', async () => {
    const policy = policyFor(PRICED);
    const cheap = await open({ policy });
    const call = await cheap.run.complete('hypothesis', messages, live());
    expect(call).toMatchObject({ settlement: 'OK' });
    if (call.status !== 'DISPATCHED') throw new Error('refused');
    const reserved = policy.reserveCost('claude-sonnet-5-5', call.requestBytes + INPUT_TOKEN_OVERHEAD, 1_200);
    // Settling a lower cost never refunds it.
    expect(await cheap.record('used_cost')).toBe(String(reserved));
    await cheap.run.finalize();
    expect(await cheap.budget('cost_total')).toBe(String(reserved));

    await redis.flushall();
    const dear = await open({
      policy,
      transport: () => Promise.resolve(answer(USAGE, { 'x-litellm-response-cost': '1' })),
    });
    expect(await dear.run.complete('discovery', messages, live())).toMatchObject({ settlement: 'OVERAGE' });
    expect(await redis.get(dear.ledger.keys.paused)).toBe('1');
    expect(Number(await dear.budget('cost_total'))).toBeGreaterThanOrEqual(1_000_000);
  });

  it('ignores gateway cost for accounting in call-cap mode', async () => {
    const { run, budget } = await open({
      transport: () => Promise.resolve(answer(USAGE, { 'x-litellm-response-cost': '1' })),
    });
    expect(await run.complete('discovery', messages, live())).toMatchObject({
      settlement: 'OK',
      result: { cost: { microUsd: 1_000_000 } },
    });
    expect(await budget('cost_total')).toBe('0');
  });
});

describe('reported tokens', () => {
  it('takes the larger of the total and its parts, and stays unknown without either', () => {
    expect(reportedTokens({ promptTokens: 10, completionTokens: 5, totalTokens: 12 })).toBe(15);
    expect(reportedTokens({ promptTokens: 10, completionTokens: 5, totalTokens: 40 })).toBe(40);
    expect(reportedTokens({ promptTokens: 10, completionTokens: null, totalTokens: null })).toBeNull();
  });
});
