import OpenAI from 'openai';
import { describe, expect, it, vi } from 'vitest';
import { GATEWAY_BASE_URL } from '../../src/server/config/env';
import {
  createGatewayClient,
  createModelPort,
  normalizeUsage,
  type CreateCompletion,
} from '../../src/server/infrastructure/model/litellm-gateway';
import type { AgentRole } from '../../src/server/config/models';

const permit = (role: AgentRole) => ({ runId: 'run-1', reservationId: 'res-1', role });
const messages = [{ role: 'user' as const, content: 'synthetic' }];
const ok = { choices: [{ finish_reason: 'stop', message: { content: '{}' } }] };
const signal = () => new AbortController().signal;
const discovery = { permit: permit('discovery'), messages };

describe('gateway adapter', () => {
  it('disables SDK retries and bounds the timeout against the exact base URL', () => {
    const client = createGatewayClient({ LITELLM_API_KEY: 'fake', LITELLM_BASE_URL: GATEWAY_BASE_URL });
    expect(client.maxRetries).toBe(0);
    expect(client.timeout).toBe(25_000);
    expect(client.baseURL).toBe(GATEWAY_BASE_URL);
  });

  it.each([
    ['discovery', 'claude-haiku', 500],
    ['experiment', 'claude-haiku', 500],
    ['hypothesis', 'claude-sonnet-5-5', 1200],
    ['adversarial', 'claude-sonnet-5-5', 650],
  ] as const)('routes %s to %s with max_tokens %i', async (role, alias, cap) => {
    const transport = vi.fn<CreateCompletion>().mockResolvedValue(ok);
    await createModelPort(transport).complete({ permit: permit(role), messages }, signal());
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0]?.[0]).toEqual({ model: alias, max_tokens: cap, messages });
  });

  it('reports missing usage as unknown rather than zero', () => {
    expect(normalizeUsage(undefined)).toEqual({ promptTokens: null, completionTokens: null, totalTokens: null });
    expect(normalizeUsage({ prompt_tokens: 3, completion_tokens: -1 })).toEqual({
      promptTokens: 3,
      completionTokens: null,
      totalTokens: null,
    });
  });

  it.each([
    [401, 'MODEL_AUTH'],
    [403, 'MODEL_AUTH'],
    [429, 'MODEL_RATE_LIMIT'],
    [500, 'MODEL_UPSTREAM'],
  ])('maps HTTP %i to %s with no retry and no raw detail', async (status, code) => {
    const failure = new OpenAI.APIError(status, undefined, 'raw detail', undefined);
    const transport = vi.fn<CreateCompletion>().mockRejectedValue(failure);
    const result = await createModelPort(transport).complete(discovery, signal());
    expect(result).toEqual({ ok: false, alias: 'claude-haiku', code });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('distinguishes timeout and invalid output', async () => {
    const timeout = createModelPort(() => Promise.reject(new OpenAI.APIConnectionTimeoutError()));
    expect(await timeout.complete(discovery, signal())).toMatchObject({ code: 'MODEL_TIMEOUT' });
    const empty = createModelPort(() => Promise.resolve({ choices: [] }));
    expect(await empty.complete(discovery, signal())).toMatchObject({ code: 'MODEL_INVALID_OUTPUT' });
  });

  it('does not dispatch when cancelled or when the request is oversized', async () => {
    const transport = vi.fn<CreateCompletion>().mockResolvedValue(ok);
    const port = createModelPort(transport);
    expect(await port.complete(discovery, AbortSignal.abort())).toMatchObject({ code: 'CANCELLED' });
    const huge = { permit: permit('discovery'), messages: [{ role: 'user' as const, content: 'x'.repeat(20_000) }] };
    expect(await port.complete(huge, signal())).toMatchObject({ code: 'BUDGET_EXCEEDED' });
    expect(transport).not.toHaveBeenCalled();
  });
});
