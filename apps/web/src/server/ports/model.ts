import type { AgentRole, ModelAlias } from '../config/models';
import type { ReplyOutline } from '../domain/reply-shape';

export interface ChatMessage {
  readonly role: 'system' | 'user';
  readonly content: string;
}

/**
 * Permission for one provider dispatch. The type proves nothing by itself: the budget ledger
 * remembers each object it issued after a successful reservation, and a `PermitRedeemer` accepts
 * that exact object once. A copy or a hand-built object is refused.
 */
export interface CallPermit {
  readonly runId: string;
  /** Also the dispatch's correlation ID. */
  readonly reservationId: string;
  readonly role: AgentRole;
  /** Size of the request the reservation was made for. A larger one is not sent. */
  readonly maxRequestBytes: number;
}

export interface PermitRedeemer {
  /** True exactly once for a permit this redeemer issued. */
  redeem(permit: CallPermit): boolean;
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

/** A per-call figure the gateway put in a response header. Not reconciled with billing. */
export interface GatewayCost {
  readonly microUsd: number;
  readonly source: 'gateway-response-header';
}

export type ModelFailureCode =
  | 'MODEL_AUTH'
  | 'MODEL_RATE_LIMIT'
  | 'MODEL_TIMEOUT'
  | 'MODEL_UPSTREAM'
  /** The reply could not be used: not the expected shape, or no text in it. */
  | 'MODEL_INVALID_OUTPUT'
  /** The reply stopped at the output cap, so it is incomplete and is never parsed. */
  | 'MODEL_TRUNCATED'
  | 'BUDGET_EXCEEDED'
  | 'PERMIT_REFUSED'
  | 'CANCELLED'
  | 'DEADLINE_EXCEEDED';

export type InvalidOutputDetail = 'MALFORMED' | 'EMPTY' | 'FILTERED';

interface DispatchRecord {
  readonly alias: ModelAlias;
  readonly correlationId: string;
  readonly durationMs: number;
  /** Kept for every reply that carried it, including rejected ones. */
  readonly usage: ModelUsage;
  /**
   * Output tokens the gateway reports as reasoning: already inside the completion count, and not in
   * the reply text. Null when not reported.
   */
  readonly reasoningTokens: number | null;
  /** False when any usage number is missing: the dispatch then counts as unknown. */
  readonly usageComplete: boolean;
  readonly finishReason: string | null;
  readonly cost: GatewayCost | null;
}

export type ModelResult =
  | (DispatchRecord & { readonly ok: true; readonly text: string })
  | (DispatchRecord & {
      readonly ok: false;
      readonly code: ModelFailureCode;
      readonly detail: InvalidOutputDetail | null;
      /** Of a completion that arrived but was not usable. Null when no reply text was received. */
      readonly replyOutline: ReplyOutline | null;
      /** False only when nothing was handed to the transport. */
      readonly dispatched: boolean;
    });

export interface ModelPort {
  complete(request: ModelRequest, signal: AbortSignal): Promise<ModelResult>;
}
