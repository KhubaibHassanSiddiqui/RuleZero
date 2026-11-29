// Server-assigned model routing (docs/13-litellm.md). Clients and agents never choose aliases.
import type { ChatMessage } from '../ports/model';
import { HAIKU_ALIAS, SONNET_ALIAS } from './env';

export type AgentRole = 'discovery' | 'experiment' | 'hypothesis' | 'adversarial';
export type ModelAlias = typeof HAIKU_ALIAS | typeof SONNET_ALIAS;

export interface ModelRoute {
  readonly alias: ModelAlias;
  readonly maxOutputTokens: number;
}

export const MODEL_ROUTES: Readonly<Record<AgentRole, ModelRoute>> = Object.freeze({
  discovery: Object.freeze({ alias: HAIKU_ALIAS, maxOutputTokens: 500 }),
  experiment: Object.freeze({ alias: HAIKU_ALIAS, maxOutputTokens: 900 }),
  hypothesis: Object.freeze({ alias: SONNET_ALIAS, maxOutputTokens: 1200 }),
  adversarial: Object.freeze({ alias: SONNET_ALIAS, maxOutputTokens: 1100 }),
});

/**
 * Hard bound on the serialized request, in UTF-8 bytes (docs/13: bounded request envelope). At the
 * measured 3 bytes per token this keeps docs/13's estimate of about 2,500 input tokens.
 */
export const MAX_REQUEST_BYTES = 7_500;

/**
 * Added to the request's byte length to bound its input tokens before dispatch. A token covers at
 * least one byte of text; the margin stands for chat framing the gateway adds. This is a bound for
 * reservation, not a measurement, and the margin itself is an assumption.
 */
export const INPUT_TOKEN_OVERHEAD = 256;

export interface CompletionParams {
  model: ModelAlias;
  messages: ChatMessage[];
  max_tokens: number;
}

/** The only request body ever sent: role decides the alias and the output cap. */
export function completionParams(role: AgentRole, messages: readonly ChatMessage[]): CompletionParams {
  const { alias, maxOutputTokens } = MODEL_ROUTES[role];
  return {
    model: alias,
    messages: messages.map(({ role: speaker, content }) => ({ role: speaker, content })),
    max_tokens: maxOutputTokens,
  };
}

export const requestBytes = (params: CompletionParams): number => Buffer.byteLength(JSON.stringify(params), 'utf8');
