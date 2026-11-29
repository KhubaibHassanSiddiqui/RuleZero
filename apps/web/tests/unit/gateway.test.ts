import OpenAI from 'openai';
import { describe, expect, it, vi } from 'vitest';
import { GATEWAY_BASE_URL } from '../../src/server/config/env';
import {
  createGatewayClient,
  createLiteLlmGateway,
  createModelPort,
  normalizeUsage,
  readGatewayCost,
  readReasoningTokens,
  type CreateCompletion,
} from '../../src/server/infrastructure/model/litellm-gateway';
import type { AgentRole } from '../../src/server/config/models';
import type { CallPermit, PermitRedeemer } from '../../src/server/ports/model';

/** Stands in for the ledger: redeems only permits it made, each once. */
function permitDesk() {
  const issued = new WeakSet<CallPermit>();
  const permits: PermitRedeemer = { redeem: (permit) => issued.delete(permit) };
  const issue = (role: AgentRole, maxRequestBytes = 10_000): CallPermit => {
    const permit = Object.freeze({ runId: 'run-1', reservationId: 'res-1', role, maxRequestBytes });
    issued.add(permit);
    return permit;
  };
  return { permits, issue };
}

const messages = [{ role: 'user' as const, content: 'synthetic' }];
const USAGE = { prompt_tokens: 30, completion_tokens: 12, total_tokens: 42 };
const ok = { choices: [{ finish_reason: 'stop', message: { content: '{}' } }], usage: USAGE };
const signal = () => new AbortController().signal;

const reply = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { headers });

function harness(transport: CreateCompletion = () => Promise.resolve(reply(ok)), timeoutMs?: number) {
  const desk = permitDesk();
  const spy = vi.fn<CreateCompletion>(transport);
  const port = createModelPort(spy, { permits: desk.permits, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
  const complete = (role: AgentRole = 'discovery', abort = signal(), content = messages) =>
    port.complete({ permit: desk.issue(role), messages: content }, abort);
  return { desk, spy, port, complete };
}

const UNKNOWN = { promptTokens: null, completionTokens: null, totalTokens: null };

describe('gateway adapter', () => {
  it('disables SDK retries and bounds the timeout against the exact base URL', () => {
    const client = createGatewayClient({ LITELLM_API_KEY: 'fake', LITELLM_BASE_URL: GATEWAY_BASE_URL });
    expect(client.maxRetries).toBe(0);
    expect(client.timeout).toBe(25_000);
    expect(client.baseURL).toBe(GATEWAY_BASE_URL);
    expect(client).toMatchObject({ logLevel: 'off', organization: null, project: null });
  });

  it.each([
    ['discovery', 'claude-haiku', 500],
    ['experiment', 'claude-haiku', 900],
    ['hypothesis', 'claude-sonnet-5-5', 1200],
    ['adversarial', 'claude-sonnet-5-5', 1100],
  ] as const)('routes %s to %s with max_tokens %i', async (role, alias, cap) => {
    const { spy, complete } = harness();
    await complete(role);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toEqual({ model: alias, max_tokens: cap, messages });
  });

  it('returns text, usage, finish reason, correlation ID, latency and a labelled gateway cost', async () => {
    const { desk, spy } = harness(() => Promise.resolve(reply(ok, { 'x-litellm-response-cost': '0.000123' })));
    let clock = 1_000;
    const port = createModelPort(spy, { permits: desk.permits, now: () => (clock += 40) });
    expect(await port.complete({ permit: desk.issue('adversarial'), messages }, signal())).toEqual({
      ok: true,
      alias: 'claude-sonnet-5-5',
      correlationId: 'res-1',
      durationMs: 40,
      text: '{}',
      finishReason: 'stop',
      usage: { promptTokens: 30, completionTokens: 12, totalTokens: 42 },
      reasoningTokens: null,
      usageComplete: true,
      cost: { microUsd: 123, source: 'gateway-response-header' },
    });
  });

  it('records reported reasoning tokens without adding them to any total', async () => {
    const usage = { ...USAGE, completion_tokens_details: { reasoning_tokens: 7 } };
    const { complete } = harness(() => Promise.resolve(reply({ choices: ok.choices, usage })));
    expect(await complete()).toMatchObject({ reasoningTokens: 7, usage: { completionTokens: 12, totalTokens: 42 } });
    for (const bad of [{ reasoning_tokens: -1 }, { reasoning_tokens: 'many' }, null]) {
      expect(readReasoningTokens({ completion_tokens_details: bad })).toBeNull();
    }
  });

  it('reads a cost header only as a plain number, rounded up', () => {
    const cost = (value: string) => readGatewayCost(new Headers({ 'x-litellm-response-cost': value }))?.microUsd;
    expect(cost('1.5e-05')).toBe(15);
    expect(cost('0.0000001')).toBe(1);
    expect(cost('0')).toBe(0);
    for (const bad of ['', '-1', 'NaN', 'None', '1,5', '0x10', 'Infinity']) expect(cost(bad)).toBeUndefined();
    expect(readGatewayCost(new Headers())).toBeNull();
  });

  it('reports missing usage as unknown rather than zero', () => {
    expect(normalizeUsage(undefined)).toEqual(UNKNOWN);
    expect(normalizeUsage({ prompt_tokens: 3, completion_tokens: -1 })).toEqual({
      promptTokens: 3,
      completionTokens: null,
      totalTokens: null,
    });
  });

  it.each([
    ['no usage', undefined],
    ['partial usage', { prompt_tokens: 3 }],
  ])('keeps a usable reply with %s, flagged as incomplete', async (_label, usage) => {
    const { complete } = harness(() => Promise.resolve(reply({ choices: ok.choices, usage })));
    expect(await complete()).toMatchObject({ ok: true, usageComplete: false });
  });

  it.each([
    ['a truncated reply', { finish_reason: 'length', message: { content: '{"role":' } }, 'MODEL_TRUNCATED', null],
    ['empty text', { finish_reason: 'stop', message: { content: '  ' } }, 'MODEL_INVALID_OUTPUT', 'EMPTY'],
    ['null content', { finish_reason: 'tool_calls', message: { content: null } }, 'MODEL_INVALID_OUTPUT', 'EMPTY'],
    ['filtered text', { finish_reason: 'content_filter', message: { content: 'x' } }, 'MODEL_INVALID_OUTPUT', 'FILTERED'],
  ])('rejects %s but keeps its usage, finish reason and cost', async (_label, choice, code, detail) => {
    const { spy, complete } = harness(() =>
      Promise.resolve(reply({ choices: [choice], usage: USAGE }, { 'x-litellm-response-cost': '0.002' })),
    );
    const result = await complete('hypothesis');
    expect(result).toMatchObject({
      ok: false,
      code,
      detail,
      dispatched: true,
      finishReason: choice.finish_reason,
      usage: { totalTokens: 42 },
      usageComplete: true,
      cost: { microUsd: 2_000 },
    });
    // Length and opening survive; the text does not.
    expect(result).toMatchObject({ replyOutline: { chars: choice.message.content?.length ?? 0 } });
    expect(JSON.stringify(result)).not.toContain('{\\"role');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['not JSON', '<html>raw detail</html>'],
    ['the wrong shape', { detail: 'raw detail' }],
    ['no choices', { choices: [], usage: USAGE }],
    ['an oversized body', 'x'.repeat(200_001)],
  ])('classifies a reply that is %s as malformed without echoing it', async (_label, body) => {
    const { complete } = harness(() => Promise.resolve(reply(body)));
    const result = await complete();
    expect(result).toMatchObject({ ok: false, code: 'MODEL_INVALID_OUTPUT', detail: 'MALFORMED', dispatched: true });
    expect(JSON.stringify(result)).not.toContain('raw detail');
  });

  it.each([
    [401, 'MODEL_AUTH'],
    [403, 'MODEL_AUTH'],
    [429, 'MODEL_RATE_LIMIT'],
    [500, 'MODEL_UPSTREAM'],
  ])('maps HTTP %i to %s with no retry and no raw detail', async (status, code) => {
    const failure = new OpenAI.APIError(status, undefined, 'raw detail', undefined);
    const { spy, complete } = harness(() => Promise.reject(failure));
    const result = await complete();
    expect(result).toEqual({
      ok: false,
      alias: 'claude-haiku',
      code,
      detail: null,
      replyOutline: null,
      dispatched: true,
      correlationId: 'res-1',
      durationMs: expect.any(Number) as number,
      usage: UNKNOWN,
      reasoningTokens: null,
      usageComplete: false,
      finishReason: null,
      cost: null,
    });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('distinguishes timeout and invalid output', async () => {
    const timeout = harness(() => Promise.reject(new OpenAI.APIConnectionTimeoutError()));
    expect(await timeout.complete()).toMatchObject({ code: 'MODEL_TIMEOUT' });
    const empty = harness(() => Promise.resolve(reply({ choices: [] })));
    expect(await empty.complete()).toMatchObject({ code: 'MODEL_INVALID_OUTPUT' });
  });

  const hanging: CreateCompletion = (_params, abort) =>
    new Promise((_resolve, reject) => {
      abort.addEventListener('abort', () => {
        reject(new Error('aborted'));
      });
    });

  it('applies its own timeout and tells it apart from cancellation and the run deadline', async () => {
    expect(await harness(hanging, 20).complete()).toMatchObject({ code: 'MODEL_TIMEOUT', dispatched: true });

    const controller = new AbortController();
    const cancelled = harness(hanging).complete('discovery', controller.signal);
    controller.abort();
    expect(await cancelled).toMatchObject({ code: 'CANCELLED', dispatched: true, usage: UNKNOWN });

    expect(await harness(hanging).complete('discovery', AbortSignal.timeout(20))).toMatchObject({
      code: 'DEADLINE_EXCEEDED',
    });
  });

  it('keeps the cost header when reading the body fails', async () => {
    const { complete } = harness(() =>
      Promise.resolve({
        headers: new Headers({ 'x-litellm-response-cost': '0.001' }),
        text: () => Promise.reject(new Error('raw detail')),
      }),
    );
    const result = await complete();
    expect(result).toMatchObject({ code: 'MODEL_UPSTREAM', usageComplete: false, cost: { microUsd: 1_000 } });
    expect(JSON.stringify(result)).not.toContain('raw detail');
  });

  it('does not dispatch when cancelled or when the request is oversized', async () => {
    const { spy, complete } = harness();
    expect(await complete('discovery', AbortSignal.abort())).toMatchObject({ code: 'CANCELLED', dispatched: false });
    const huge = [{ role: 'user' as const, content: 'x'.repeat(20_000) }];
    expect(await complete('discovery', signal(), huge)).toMatchObject({ code: 'BUDGET_EXCEEDED', dispatched: false });
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuses a forged, copied, reused or outgrown permit without dispatching', async () => {
    const { desk, spy, port } = harness();
    const send = (permit: CallPermit) => port.complete({ permit, messages }, signal());
    const forged: CallPermit = { runId: 'run-1', reservationId: 'res-1', role: 'discovery', maxRequestBytes: 10_000 };
    expect(await send(forged)).toMatchObject({ code: 'PERMIT_REFUSED', dispatched: false });
    const real = desk.issue('discovery');
    // A copy with a dearer role is not the permit that was issued.
    expect(await send({ ...real, role: 'hypothesis' })).toMatchObject({ code: 'PERMIT_REFUSED' });
    expect(spy).not.toHaveBeenCalled();
    expect(await send(real)).toMatchObject({ ok: true });
    expect(await send(real)).toMatchObject({ code: 'PERMIT_REFUSED' });
    expect(await send(desk.issue('discovery', 20))).toMatchObject({ code: 'BUDGET_EXCEEDED', dispatched: false });
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('gateway adapter through the real SDK with a fake fetch', () => {
  const env = { LITELLM_API_KEY: 'fake-key', LITELLM_BASE_URL: GATEWAY_BASE_URL } as const;

  function sdk(respond: () => Response) {
    const desk = permitDesk();
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(respond()));
    const port = createLiteLlmGateway(env, { permits: desk.permits, fetch });
    return { fetch, complete: () => port.complete({ permit: desk.issue('discovery'), messages }, signal()) };
  }

  it('sends one request to the exact URL with the server body and refuses redirects', async () => {
    const { fetch, complete } = sdk(() => reply(ok, { 'content-type': 'application/json' }));
    expect(await complete()).toMatchObject({ ok: true, usageComplete: true });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(`${GATEWAY_BASE_URL}/chat/completions`);
    expect(init?.redirect).toBe('error');
    expect(JSON.parse(init?.body as string)).toEqual({ model: 'claude-haiku', max_tokens: 500, messages });
  });

  it.each([408, 409, 429, 500, 503])('never retries HTTP %i, even when the gateway asks for it', async (status) => {
    const { fetch, complete } = sdk(
      () =>
        new Response('raw detail', {
          status,
          headers: { 'x-should-retry': 'true', 'retry-after': '0', 'x-litellm-response-cost': '0.001' },
        }),
    );
    const result = await complete();
    expect(result).toMatchObject({ ok: false, dispatched: true, cost: { microUsd: 1_000 } });
    expect(JSON.stringify(result)).not.toMatch(/raw detail|fake-key/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('never retries a connection failure, and keeps the key out of the result', async () => {
    const { fetch, complete } = sdk(() => {
      throw new TypeError('fetch failed with fake-key');
    });
    const result = await complete();
    expect(result).toMatchObject({ ok: false, code: 'MODEL_UPSTREAM' });
    expect(JSON.stringify(result)).not.toContain('fake-key');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps headers when the body is not JSON', async () => {
    const { complete } = sdk(() => reply('not json', { 'x-litellm-response-cost': '0.001' }));
    expect(await complete()).toMatchObject({ detail: 'MALFORMED', cost: { microUsd: 1_000 } });
  });
});
