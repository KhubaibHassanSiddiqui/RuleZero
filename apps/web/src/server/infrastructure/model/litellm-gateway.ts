// Gateway adapter skeleton. Phase 3 adds structured decision parsing and settlement.
// Nothing in Phase 0 calls createLiteLlmGateway from a route.
import 'server-only';
import OpenAI from 'openai';
import { z } from 'zod';
import type { WebEnv } from '../../config/env';
import { MAX_REQUEST_BYTES, MODEL_ROUTES } from '../../config/models';
import type { ChatMessage, ModelFailureCode, ModelPort, ModelUsage } from '../../ports/model';

export interface CompletionParams {
  model: string;
  messages: ChatMessage[];
  max_tokens: number;
}

export type CreateCompletion = (params: CompletionParams, signal: AbortSignal) => Promise<unknown>;

const tokenCount = z.number().int().nonnegative();

export function normalizeUsage(raw: unknown): ModelUsage {
  const read = (key: string): number | null => {
    const parsed = z.object({ [key]: tokenCount }).safeParse(raw);
    return parsed.success ? (parsed.data[key] ?? null) : null;
  };
  // total_tokens is taken as reported; reasoning tokens are never added on top.
  return { promptTokens: read('prompt_tokens'), completionTokens: read('completion_tokens'), totalTokens: read('total_tokens') };
}

const completionSchema = z.object({
  choices: z
    .array(z.object({ finish_reason: z.string().nullish(), message: z.object({ content: z.string().min(1) }) }))
    .min(1),
  usage: z.unknown().optional(),
});

function failureCode(error: unknown, signal: AbortSignal): ModelFailureCode {
  if (signal.aborted) return 'CANCELLED';
  if (error instanceof OpenAI.APIConnectionTimeoutError) return 'MODEL_TIMEOUT';
  if (error instanceof OpenAI.APIError) {
    if (error.status === 401 || error.status === 403) return 'MODEL_AUTH';
    if (error.status === 429) return 'MODEL_RATE_LIMIT';
  }
  return 'MODEL_UPSTREAM';
}

export function createModelPort(createCompletion: CreateCompletion): ModelPort {
  return {
    async complete({ permit, messages }, signal) {
      const { alias, maxOutputTokens } = MODEL_ROUTES[permit.role];
      if (signal.aborted) return { ok: false, alias, code: 'CANCELLED' };
      const params: CompletionParams = { model: alias, messages: [...messages], max_tokens: maxOutputTokens };
      if (Buffer.byteLength(JSON.stringify(params), 'utf8') > MAX_REQUEST_BYTES) {
        return { ok: false, alias, code: 'BUDGET_EXCEEDED' };
      }
      try {
        const parsed = completionSchema.safeParse(await createCompletion(params, signal));
        const choice = parsed.success ? parsed.data.choices[0] : undefined;
        if (!parsed.success || !choice) return { ok: false, alias, code: 'MODEL_INVALID_OUTPUT' };
        return {
          ok: true,
          alias,
          text: choice.message.content,
          truncated: choice.finish_reason === 'length',
          usage: normalizeUsage(parsed.data.usage),
        };
      } catch (error) {
        // The raw provider error is deliberately neither logged nor returned.
        return { ok: false, alias, code: failureCode(error, signal) };
      }
    },
  };
}

export function createGatewayClient(env: Pick<WebEnv, 'LITELLM_API_KEY' | 'LITELLM_BASE_URL'>): OpenAI {
  return new OpenAI({ apiKey: env.LITELLM_API_KEY, baseURL: env.LITELLM_BASE_URL, maxRetries: 0, timeout: 25_000 });
}

export function createLiteLlmGateway(env: Pick<WebEnv, 'LITELLM_API_KEY' | 'LITELLM_BASE_URL'>): ModelPort {
  const client = createGatewayClient(env);
  return createModelPort((params, signal) => client.chat.completions.create(params, { signal }));
}
