// Server-only adapter for the organizer's OpenAI-compatible gateway. One permit, one request, no
// retry. Prompts, replies, headers and provider error text are never logged or put in a failure.
import 'server-only';
import OpenAI from 'openai';
import { z } from 'zod';
import type { WebEnv } from '../../config/env';
import { completionParams, MODEL_ROUTES, requestBytes, type CompletionParams } from '../../config/models';
import { abortCode } from '../../domain/experiment/failures';
import { outlineReply, type ReplyOutline } from '../../domain/reply-shape';
import type {
  GatewayCost,
  InvalidOutputDetail,
  ModelFailureCode,
  ModelPort,
  ModelResult,
  ModelUsage,
  PermitRedeemer,
} from '../../ports/model';

export type { CompletionParams } from '../../config/models';

/** Covers the whole exchange, including reading the reply body. */
export const REQUEST_TIMEOUT_MS = 25_000;
const MAX_REPLY_CHARS = 200_000;
const COST_HEADER = 'x-litellm-response-cost';

export interface HeaderReader {
  get(name: string): string | null;
}

/** What the transport hands back for a successful HTTP status. A `Response` satisfies it. */
export interface TransportReply {
  readonly headers: HeaderReader;
  text(): Promise<string>;
}

export type CreateCompletion = (params: CompletionParams, signal: AbortSignal) => Promise<TransportReply>;

const tokenCount = z.number().int().nonnegative().max(10_000_000);

export function normalizeUsage(raw: unknown): ModelUsage {
  const read = (key: string): number | null => {
    const parsed = z.object({ [key]: tokenCount }).safeParse(raw);
    return parsed.success ? (parsed.data[key] ?? null) : null;
  };
  // total_tokens is taken as reported; reasoning tokens are never added on top.
  return { promptTokens: read('prompt_tokens'), completionTokens: read('completion_tokens'), totalTokens: read('total_tokens') };
}

const UNKNOWN_USAGE: ModelUsage = { promptTokens: null, completionTokens: null, totalTokens: null };

const reasoningSchema = z.object({ completion_tokens_details: z.object({ reasoning_tokens: tokenCount }) });

/** A diagnostic only: it is part of the completion count and is never added to any total. */
export function readReasoningTokens(rawUsage: unknown): number | null {
  const parsed = reasoningSchema.safeParse(rawUsage);
  return parsed.success ? parsed.data.completion_tokens_details.reasoning_tokens : null;
}

const isComplete = (usage: ModelUsage): boolean => Object.values(usage).every((value) => value !== null);

const COST_TEXT = /^\d{1,6}(?:\.\d{1,20})?(?:[eE]-?\d{1,2})?$/;

/** Rounded up to whole micro-USD; null when the header is absent or not a plain number. */
export function readGatewayCost(headers: HeaderReader | undefined): GatewayCost | null {
  const text = headers?.get(COST_HEADER)?.trim();
  if (text === undefined || !COST_TEXT.test(text)) return null;
  // The small allowance stops float noise from rounding an exact figure up; max() also clears -0.
  const microUsd = Math.max(0, Math.ceil(Number(text) * 1_000_000 - 1e-6));
  if (!Number.isSafeInteger(microUsd)) return null;
  return { microUsd, source: 'gateway-response-header' };
}

const replySchema = z.object({
  choices: z
    .array(z.object({ finish_reason: z.string().max(40).nullish(), message: z.object({ content: z.string().nullish() }) }))
    .min(1),
});

function parseJson(text: string): unknown {
  if (text.length > MAX_REPLY_CHARS) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

type Verdict =
  | { ok: true; text: string; finishReason: string | null }
  | {
      ok: false;
      code: ModelFailureCode;
      detail: InvalidOutputDetail | null;
      finishReason: string | null;
      replyOutline: ReplyOutline | null;
    };

function judge(body: unknown): Verdict {
  const parsed = replySchema.safeParse(body);
  const choice = parsed.success ? parsed.data.choices[0] : undefined;
  if (!choice) {
    return { ok: false, code: 'MODEL_INVALID_OUTPUT', detail: 'MALFORMED', finishReason: null, replyOutline: null };
  }
  const finishReason = choice.finish_reason ?? null;
  const text = choice.message.content ?? '';
  const unusable = (code: ModelFailureCode, detail: InvalidOutputDetail | null): Verdict => ({
    ok: false,
    code,
    detail,
    finishReason,
    // The text itself goes no further than this.
    replyOutline: outlineReply(text),
  });
  if (finishReason === 'length') return unusable('MODEL_TRUNCATED', null);
  if (finishReason === 'content_filter') return unusable('MODEL_INVALID_OUTPUT', 'FILTERED');
  if (text.trim() === '') return unusable('MODEL_INVALID_OUTPUT', 'EMPTY');
  return { ok: true, text, finishReason };
}

function transportFailure(error: unknown, caller: AbortSignal, timeout: AbortSignal): ModelFailureCode {
  if (caller.aborted) return abortCode(caller);
  if (timeout.aborted || error instanceof OpenAI.APIConnectionTimeoutError) return 'MODEL_TIMEOUT';
  if (error instanceof OpenAI.APIError) {
    if (error.status === 401 || error.status === 403) return 'MODEL_AUTH';
    if (error.status === 429) return 'MODEL_RATE_LIMIT';
  }
  return 'MODEL_UPSTREAM';
}

/** An HTTP error reply can still carry the cost header. */
const errorHeaders = (error: unknown): HeaderReader | undefined =>
  error instanceof OpenAI.APIError ? (error.headers as HeaderReader | undefined) : undefined;

export interface ModelPortOptions {
  /** The ledger that issued the permits. */
  permits: PermitRedeemer;
  timeoutMs?: number;
  now?: () => number;
}

export function createModelPort(createCompletion: CreateCompletion, options: ModelPortOptions): ModelPort {
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  return {
    async complete({ permit, messages }, signal): Promise<ModelResult> {
      const { alias } = MODEL_ROUTES[permit.role];
      const startedAt = now();
      const record = (
        usage: ModelUsage,
        finishReason: string | null,
        cost: GatewayCost | null,
        reasoningTokens: number | null = null,
      ) => ({
        alias,
        correlationId: permit.reservationId,
        durationMs: Math.max(0, Math.round(now() - startedAt)),
        usage,
        reasoningTokens,
        usageComplete: isComplete(usage),
        finishReason,
        cost,
      });
      const refuse = (code: ModelFailureCode): ModelResult => ({
        ok: false,
        code,
        detail: null,
        replyOutline: null,
        dispatched: false,
        ...record(UNKNOWN_USAGE, null, null),
      });

      if (signal.aborted) return refuse(abortCode(signal));
      const params = completionParams(permit.role, messages);
      const bytes = requestBytes(params);
      if (bytes > permit.maxRequestBytes) return refuse('BUDGET_EXCEEDED');
      // Redeemed last, immediately before the dispatch it pays for.
      if (!options.permits.redeem(permit)) return refuse('PERMIT_REFUSED');

      const timeout = AbortSignal.timeout(timeoutMs);
      let headers: HeaderReader | undefined;
      try {
        const reply = await createCompletion(params, AbortSignal.any([signal, timeout]));
        headers = reply.headers;
        const body = parseJson(await reply.text());
        // Usage and cost are read first, so a rejected reply keeps them.
        const rawUsage = (body as { usage?: unknown } | null | undefined)?.usage;
        const usage = normalizeUsage(rawUsage);
        const verdict = judge(body);
        const base = record(usage, verdict.finishReason, readGatewayCost(headers), readReasoningTokens(rawUsage));
        return verdict.ok
          ? { ok: true, text: verdict.text, ...base }
          : {
              ok: false,
              code: verdict.code,
              detail: verdict.detail,
              replyOutline: verdict.replyOutline,
              dispatched: true,
              ...base,
            };
      } catch (error) {
        // The raw provider error is deliberately neither logged nor returned.
        return {
          ok: false,
          code: transportFailure(error, signal, timeout),
          detail: null,
          replyOutline: null,
          dispatched: true,
          ...record(UNKNOWN_USAGE, null, readGatewayCost(headers ?? errorHeaders(error))),
        };
      }
    },
  };
}

type GatewayEnv = Pick<WebEnv, 'LITELLM_API_KEY' | 'LITELLM_BASE_URL'>;

/** `fetch` is replaced only in tests. */
export function createGatewayClient(env: GatewayEnv, fetch?: typeof globalThis.fetch): OpenAI {
  return new OpenAI({
    apiKey: env.LITELLM_API_KEY,
    baseURL: env.LITELLM_BASE_URL,
    maxRetries: 0,
    timeout: REQUEST_TIMEOUT_MS,
    // The SDK would otherwise take these from the environment, including a body-logging level.
    logLevel: 'off',
    organization: null,
    project: null,
    // The bearer key must never follow a redirect.
    fetchOptions: { redirect: 'error' },
    ...(fetch ? { fetch } : {}),
  });
}

/** `GET /models`: what the key may use. It requests no completion. */
export async function listModelIds(env: GatewayEnv, signal: AbortSignal, fetch?: typeof globalThis.fetch): Promise<string[]> {
  const page = await createGatewayClient(env, fetch).models.list({ signal });
  const listed = z.array(z.object({ id: z.string().max(200) })).max(1_000).parse(page.data);
  return listed.map((model) => model.id);
}

export function createLiteLlmGateway(
  env: GatewayEnv,
  options: ModelPortOptions & { fetch?: typeof globalThis.fetch },
): ModelPort {
  const client = createGatewayClient(env, options.fetch);
  // The raw response keeps the headers, and the usage of a body the SDK could not parse.
  return createModelPort((params, signal) => client.chat.completions.create(params, { signal }).asResponse(), options);
}
