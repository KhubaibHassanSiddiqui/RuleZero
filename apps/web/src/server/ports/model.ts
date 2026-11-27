import type { AgentRole, ModelAlias } from '../config/models';

export interface ChatMessage {
  readonly role: 'system' | 'user';
  readonly content: string;
}

/** Proof that the durable budget ledger admitted exactly this provider dispatch. */
export interface CallPermit {
  readonly runId: string;
  readonly reservationId: string;
  readonly role: AgentRole;
}

export interface ModelRequest {
  readonly permit: CallPermit;
  readonly messages: readonly ChatMessage[];
}

/** `null` means unknown, never zero. */
export interface ModelUsage {
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  readonly totalTokens: number | null;
}

export type ModelFailureCode =
  | 'MODEL_AUTH'
  | 'MODEL_RATE_LIMIT'
  | 'MODEL_TIMEOUT'
  | 'MODEL_INVALID_OUTPUT'
  | 'MODEL_UPSTREAM'
  | 'BUDGET_EXCEEDED'
  | 'CANCELLED';

export type ModelResult =
  | { readonly ok: true; readonly alias: ModelAlias; readonly text: string; readonly truncated: boolean; readonly usage: ModelUsage }
  | { readonly ok: false; readonly alias: ModelAlias; readonly code: ModelFailureCode };

export interface ModelPort {
  complete(request: ModelRequest, signal: AbortSignal): Promise<ModelResult>;
}
