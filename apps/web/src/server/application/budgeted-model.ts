// The one way an agent reaches a model: reserve, dispatch once, settle. Nothing here retries.
import { randomUUID } from 'node:crypto';
import { completionParams, INPUT_TOKEN_OVERHEAD, MAX_REQUEST_BYTES, requestBytes, type AgentRole } from '../config/models';
import type { PaidPolicy } from '../config/paid-policy';
import { abortCode } from '../domain/experiment/failures';
import type { BudgetLedger, LedgerOutcome, LedgerRefusal, RunLease, Settlement } from '../ports/budget';
import type { ChatMessage, ModelPort, ModelResult, ModelUsage } from '../ports/model';

export type CallRefusal =
  LedgerRefusal | 'REQUEST_TOO_LARGE' | 'SESSION_STOPPED' | 'CALL_IN_PROGRESS' | 'CANCELLED' | 'DEADLINE_EXCEEDED';

export type ModelCall =
  /** Nothing was sent. */
  | { readonly status: 'REFUSED'; readonly refusal: CallRefusal }
  | {
      readonly status: 'DISPATCHED';
      readonly role: AgentRole;
      readonly requestBytes: number;
      /** Held before dispatch. An estimate bound, never a measurement. */
      readonly tokenBound: number;
      readonly result: ModelResult;
      readonly settlement: LedgerOutcome;
    };

/** What agents and the orchestrator are given: no lease, ledger or permit is reachable from it. */
export interface AgentModel {
  complete(role: AgentRole, messages: readonly ChatMessage[], signal: AbortSignal): Promise<ModelCall>;
}

export interface PaidRun extends AgentModel {
  readonly lease: RunLease;
  /** Why no further dispatch will be made, or null. */
  readonly stopReason: string | null;
  cancel(): Promise<LedgerOutcome>;
  /** Returns the never-reserved part of the envelope. Anything uncertain stays charged. */
  finalize(): Promise<LedgerOutcome>;
}

export type PaidRunResult =
  { ok: true; run: PaidRun } | { ok: false; refusal: LedgerRefusal | 'RUN_ID_NOT_APPROVED' };

/** The larger of the reported total and the reported parts; null while either is unknown. */
export function reportedTokens(usage: ModelUsage): number | null {
  const { promptTokens, completionTokens, totalTokens } = usage;
  const parts = promptTokens !== null && completionTokens !== null ? promptTokens + completionTokens : null;
  if (totalTokens === null) return parts;
  return parts === null ? totalTokens : Math.max(totalTokens, parts);
}

function settlementOf(policy: PaidPolicy, result: ModelResult): Settlement {
  // Usage is believed only when the reply carried all of it.
  const known = result.usageComplete;
  const estimated = known ? policy.settledCost(result.alias, result.usage) : null;
  // In call-cap mode cost is not accounted, whatever a header says.
  const reported = policy.mode === 'verified-price' ? (result.cost?.microUsd ?? null) : null;
  const costs = [estimated, reported].filter((value) => value !== null);
  return {
    totalTokens: known ? reportedTokens(result.usage) : null,
    costMicroUsd: costs.length > 0 ? Math.max(...costs) : null,
  };
}

export async function openPaidRun(options: {
  runId: string;
  policy: PaidPolicy;
  ledger: BudgetLedger;
  model: ModelPort;
  newId?: () => string;
}): Promise<PaidRunResult> {
  const { runId, policy, ledger, model } = options;
  const newId = options.newId ?? randomUUID;
  // The one-time claim follows from the policy, so a caller cannot leave it out.
  const oneTime = policy.oneTimeRunId !== null;
  if (oneTime && runId !== policy.oneTimeRunId) return { ok: false, refusal: 'RUN_ID_NOT_APPROVED' };
  const admission = await ledger.admit({
    oneTime,
    runId,
    phase: policy.phase,
    envelope: policy.envelope,
    limits: policy.limits,
    leaseTtlMs: policy.leaseTtlMs,
    durationMs: policy.durationMs,
    recordTtlSeconds: policy.recordTtlSeconds,
  });
  if (admission.outcome !== 'OK') return { ok: false, refusal: admission.outcome };
  const { lease } = admission;
  let stopReason: string | null = null;
  let busy = false;

  async function dispatch(role: AgentRole, messages: readonly ChatMessage[], signal: AbortSignal): Promise<ModelCall> {
    const refused = (refusal: CallRefusal): ModelCall => ({ status: 'REFUSED', refusal });
    if (stopReason !== null) return refused('SESSION_STOPPED');
    if (signal.aborted) return refused(abortCode(signal));
    const params = completionParams(role, messages);
    const bytes = requestBytes(params);
    if (bytes > MAX_REQUEST_BYTES) return refused('REQUEST_TOO_LARGE');
    const tokenBound = bytes + INPUT_TOKEN_OVERHEAD + params.max_tokens;
    const reservationId = newId();
    const reservation = await ledger.reserve({
      lease,
      reservationId,
      role,
      requestBytes: bytes,
      tokenBound,
      costMicroUsd: policy.reserveCost(params.model, bytes + INPUT_TOKEN_OVERHEAD, params.max_tokens),
      limits: policy.limits,
    });
    if (reservation.outcome !== 'OK') {
      // A rate or token refusal can pass later or for a smaller request; the others cannot.
      if (reservation.outcome !== 'RATE_LIMIT' && reservation.outcome !== 'TOKEN_CAP') stopReason = reservation.outcome;
      return refused(reservation.outcome);
    }
    // If the signal aborted meanwhile, the port sends nothing and the reservation stays charged.
    const result = await model.complete({ permit: reservation.permit, messages }, signal);
    const settlement = await ledger.settle(lease, reservationId, settlementOf(policy, result));
    if (settlement !== 'OK') stopReason = `settlement ${settlement}`;
    else if (!result.ok && (result.code === 'MODEL_AUTH' || result.code === 'PERMIT_REFUSED')) stopReason = result.code;
    return { status: 'DISPATCHED', role, requestBytes: bytes, tokenBound, result, settlement };
  }

  return {
    ok: true,
    run: {
      lease,
      get stopReason() {
        return stopReason;
      },
      async complete(role, messages, signal) {
        // Decisions are strictly sequential: each one depends on the last.
        if (busy) return { status: 'REFUSED', refusal: 'CALL_IN_PROGRESS' };
        busy = true;
        try {
          return await dispatch(role, messages, signal);
        } finally {
          busy = false;
        }
      },
      cancel() {
        stopReason ??= 'CANCELLED';
        return ledger.cancel(lease.runId);
      },
      finalize() {
        stopReason ??= 'FINALIZED';
        return ledger.finalize(lease);
      },
    },
  };
}
