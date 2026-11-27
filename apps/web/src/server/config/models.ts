// Server-assigned model routing (docs/13-litellm.md). Clients and agents never choose aliases.
import { HAIKU_ALIAS, SONNET_ALIAS } from './env';

export type AgentRole = 'discovery' | 'experiment' | 'hypothesis' | 'adversarial';
export type ModelAlias = typeof HAIKU_ALIAS | typeof SONNET_ALIAS;

export interface ModelRoute {
  readonly alias: ModelAlias;
  readonly maxOutputTokens: number;
}

export const MODEL_ROUTES: Readonly<Record<AgentRole, ModelRoute>> = Object.freeze({
  discovery: Object.freeze({ alias: HAIKU_ALIAS, maxOutputTokens: 500 }),
  experiment: Object.freeze({ alias: HAIKU_ALIAS, maxOutputTokens: 500 }),
  hypothesis: Object.freeze({ alias: SONNET_ALIAS, maxOutputTokens: 1200 }),
  adversarial: Object.freeze({ alias: SONNET_ALIAS, maxOutputTokens: 650 }),
});

/** Hard bound on the serialized request, in UTF-8 bytes (docs/13: bounded request envelope). */
export const MAX_REQUEST_BYTES = 10_000;
