// The durable budget ledger every paid dispatch goes through (docs/06 operations 2, 4 and 5).
import type { AgentRole } from '../config/models';
import type { CallPermit, PermitRedeemer } from './model';

export type BudgetPhase = 'development' | 'judging';

export const LEDGER_OUTCOMES = [
  'OK',
  /** Recorded, but reported usage was above what had been reserved. Dispatching stops. */
  'OVERAGE',
  'PAUSED',
  /** This one-time run ID has already been admitted once. */
  'APPROVAL_USED',
  'BUSY',
  'LEASE_LOST',
  'DUPLICATE',
  'UNKNOWN_RUN',
  'UNKNOWN_RESERVATION',
  'RUN_CLOSED',
  'RUN_HALTED',
  'CANCELLED',
  'DEADLINE',
  'RUN_CAP',
  'TOKEN_CAP',
  'RUN_COST_CAP',
  'PHASE_CAP',
  'GLOBAL_CAP',
  'PHASE_COST_CAP',
  'GLOBAL_COST_CAP',
  'RATE_LIMIT',
  /** API admission only: the run is missing or belongs to another owner. */
  'NOT_FOUND',
  /** API admission only: the run is not waiting to be executed. */
  'NOT_QUEUED',
  /** The global budget of target submissions cannot hold another run. */
  'TARGET_CAP',
] as const;

/** STORAGE_UNAVAILABLE covers errors and unexpected replies: callers must treat it as refusal. */
export type LedgerOutcome = (typeof LEDGER_OUTCOMES)[number] | 'STORAGE_UNAVAILABLE';

export type LedgerRefusal = Exclude<LedgerOutcome, 'OK'>;

/** Limits that hold across runs. They come from server configuration only. */
export interface ContestLimits {
  readonly phaseCalls: number;
  readonly globalCalls: number;
  readonly phaseCostMicroUsd: number;
  readonly globalCostMicroUsd: number;
  readonly requestsPerMinute: number;
}

/** What admission sets aside for one run. */
export interface RunEnvelope {
  readonly calls: number;
  readonly tokens: number;
  readonly costMicroUsd: number;
}

/** The fencing identity of the one active run. */
export interface RunLease {
  readonly runId: string;
  readonly leaseToken: string;
  /** Strictly increasing across admissions, so an older holder can never pass for a newer one. */
  readonly fence: number;
}

export interface AdmitRequest {
  readonly runId: string;
  readonly phase: BudgetPhase;
  readonly envelope: RunEnvelope;
  readonly limits: ContestLimits;
  readonly leaseTtlMs: number;
  readonly durationMs: number;
  readonly recordTtlSeconds: number;
  /** Also claim the run ID permanently, so that it can never be admitted again. */
  readonly oneTime: boolean;
}

export interface ReserveCall {
  readonly lease: RunLease;
  readonly reservationId: string;
  readonly role: AgentRole;
  readonly requestBytes: number;
  /** Conservative input plus output tokens, held until real usage is known. */
  readonly tokenBound: number;
  readonly costMicroUsd: number;
  readonly limits: ContestLimits;
}

/** `null` means unknown: whatever was reserved stays charged. */
export interface Settlement {
  readonly totalTokens: number | null;
  readonly costMicroUsd: number | null;
}

export type Admission = { readonly outcome: 'OK'; readonly lease: RunLease } | { readonly outcome: LedgerRefusal };

export type Reservation = { readonly outcome: 'OK'; readonly permit: CallPermit } | { readonly outcome: LedgerRefusal };

export interface BudgetLedger extends PermitRedeemer {
  /** Takes the one active lease and charges the whole run envelope up front. */
  admit(request: AdmitRequest): Promise<Admission>;
  /** Draws one call from the run's envelope. A permit exists only if this succeeded. */
  reserve(request: ReserveCall): Promise<Reservation>;
  /** Records what one reserved call used. Applies once. Never returns a call. */
  settle(lease: RunLease, reservationId: string, used: Settlement): Promise<LedgerOutcome>;
  /** Refuses every later reservation of this run. */
  cancel(runId: string): Promise<LedgerOutcome>;
  /** Only the live lease holder may return the never-reserved part of the envelope, once. */
  finalize(lease: RunLease): Promise<LedgerOutcome>;
}
