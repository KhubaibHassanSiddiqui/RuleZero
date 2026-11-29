// Durable run state (docs/06). Every method that changes more than one thing is one atomic script,
// and every change to an executing run is fenced by its lease. Storage replies that are lost or
// unexpected come back as STORAGE_UNAVAILABLE, which callers must treat as a refusal.
import type { AttemptInfo, CandidateInfo, HoldoutPlanInfo, ManualComparison, RunLimitsInfo } from '../domain/run/export';
import type { RunEvent, RunStatus, TerminalStatus } from '../domain/run/events';
import type { RunUsage } from '../domain/run/snapshot';
import type { VerificationSummary } from '../domain/run/verification';
import type { UiSnapshot, WorkflowMapping } from '../domain/experiment/ui';
import type { ValidRuleModel } from '../domain/pricing/rule-model';
import type { QuoteModel } from '../../shared/contract/quote-model';
import type { AdmitRequest, Admission, RunLease } from './budget';

/** Stored sizes (docs/06): every list and record of a run is bounded. */
export const MAX_RUN_EVENT_BYTES = 786_432;
export const MAX_STORED_OBSERVATIONS = 100;
export const MAX_STORED_CANDIDATES = 9;
export const MAX_CANDIDATE_BYTES = 16_384;
export const MAX_REPORT_BYTES = 65_536;
export const QUEUED_RETENTION_SECONDS = 900;
export const MIN_SECONDS_AFTER_ADMISSION = 3_600;
export const EVENT_PAGE_SIZE = 100;

/** A model of either rule language, as validated when it was stored. */
export type StoredModel = ValidRuleModel | (QuoteModel & { readonly schemaVersion: 2 });

export type RepositoryFailure = 'STORAGE_UNAVAILABLE';

/** The server-side record of a run. `targetUrl` holds the challenge token: it never leaves the server. */
export interface StoredRun {
  readonly runId: string;
  readonly targetUrl: string;
  readonly mode: 'ui' | 'api';
  readonly status: RunStatus;
  readonly round: number;
  /** Counts applied appends, so that a resent one changes nothing. */
  readonly rev: number;
  readonly latestSeq: number;
  readonly eventBytes: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly endedAt: string | null;
  readonly cancelRequested: boolean;
  readonly targetAttempts: number;
  readonly validTrainingObservations: number;
  readonly candidateCount: number;
  readonly counterexampleCount: number;
  readonly usage: RunUsage;
  readonly frozenModel: StoredModel | null;
  readonly modelHash: string | null;
  readonly verification: VerificationSummary | null;
  readonly limitations: readonly string[];
  readonly errorCode: string | null;
  readonly idempotencyKey: string;
  readonly manualUsed: number;
  readonly limits: RunLimitsInfo | null;
  readonly uiSnapshot: UiSnapshot | null;
  readonly mapping: WorkflowMapping | null;
  readonly holdoutPlan: HoldoutPlanInfo | null;
  /** True while the lease this run was admitted with is the active one. */
  readonly leaseHeld: boolean;
}

export interface RateRule {
  /** Route name; part of the counter key. */
  readonly route: string;
  readonly ownerLimit: number;
  readonly globalLimit: number;
  readonly windowSeconds: number;
}

export interface CreateRun {
  readonly runId: string;
  readonly ownerHash: string;
  readonly idempotencyKey: string;
  readonly requestHash: string;
  readonly targetUrl: string;
  readonly nowIso: string;
  readonly rate: RateRule;
}

export type CreateOutcome =
  | { readonly outcome: 'CREATED' }
  | { readonly outcome: 'REPLAY'; readonly runId: string }
  | { readonly outcome: 'OWNER_BUSY'; readonly runId: string }
  | { readonly outcome: 'CONFLICT' | 'RATE_LIMIT' | RepositoryFailure };

export interface AdmitExecution {
  readonly ownerHash: string;
  readonly idempotencyKey: string;
  readonly limits: RunLimitsInfo;
  readonly targetAttemptCap: number;
  readonly nowIso: string;
}

/** Fields one append may change. Absent fields keep their value. */
export interface RunPatch {
  status?: RunStatus;
  round?: number;
  usage?: RunUsage;
  verification?: VerificationSummary;
  candidateCount?: number;
  counterexampleCount?: number;
  validTrainingObservations?: number;
  uiSnapshot?: UiSnapshot;
  mapping?: WorkflowMapping;
  holdoutPlan?: HoldoutPlanInfo;
}

export interface AppendBatch {
  readonly lease: RunLease;
  readonly expectedRev: number;
  readonly nowIso: string;
  /** In sequence order, continuing from the stored sequence. */
  readonly events: readonly RunEvent[];
  readonly attempts: readonly AttemptInfo[];
  readonly candidates: readonly CandidateInfo[];
  readonly patch: RunPatch;
  /** Set once, atomically, and never changed. */
  readonly freeze: { readonly model: StoredModel | QuoteModel; readonly modelHash: string } | null;
  /** Owner-private per-call gateway cost. No route reads it. */
  readonly privateCosts: readonly { readonly reservationId: string; readonly microUsd: number }[];
}

export type AppendOutcome =
  | { readonly outcome: 'OK'; readonly cancelRequested: boolean }
  | { readonly outcome: 'LEASE_LOST' | 'RUN_CLOSED' | 'CONFLICT' | 'ALREADY_FROZEN' | 'TOO_LARGE' | RepositoryFailure };

export type ChargeOutcome =
  | 'OK'
  | 'LEASE_LOST'
  | 'PAUSED'
  | 'RUN_CLOSED'
  | 'CANCELLED'
  | 'DEADLINE'
  | 'RUN_CAP'
  | 'TARGET_CAP'
  | RepositoryFailure;

export interface ControlState {
  readonly cancelRequested: boolean;
  readonly leaseHeld: boolean;
}

/** One of the two ways a run may end: as computed, or cancelled if a cancel was accepted first. */
export interface Ending {
  readonly status: TerminalStatus;
  readonly errorCode: string | null;
  /** The final stage change and `run_ended`, in sequence order. */
  readonly events: readonly RunEvent[];
}

export interface FinalizeRun {
  readonly lease: RunLease;
  readonly ownerHash: string;
  readonly nowIso: string;
  readonly firstSeq: number;
  readonly computed: Ending;
  readonly cancelled: Ending;
  readonly usage: RunUsage;
  readonly verification: VerificationSummary | null;
  readonly limitations: readonly string[];
  /** Serialized `StoredReport`. */
  readonly report: string;
}

export type FinalizeOutcome =
  | { readonly outcome: 'OK'; readonly status: TerminalStatus }
  /** Nothing was written: the events must continue from `latestSeq`. */
  | { readonly outcome: 'SEQUENCE'; readonly latestSeq: number }
  | { readonly outcome: 'LEASE_LOST' | 'RUN_CLOSED' | 'BAD_TRANSITION' | RepositoryFailure };

export type CancelOutcome =
  | { readonly outcome: 'REQUESTED' | 'ENDED' | 'TERMINAL'; readonly status: RunStatus }
  | { readonly outcome: 'NOT_FOUND' | RepositoryFailure };

export interface ReconcileRequest {
  readonly runId: string;
  readonly ownerHash: string;
  readonly nowIso: string;
  readonly firstSeq: number;
  /** One prepared ending for each status reconciliation may choose. */
  readonly cancelled: Ending;
  readonly partial: Ending;
  readonly failed: Ending;
  readonly limitations: readonly string[];
}

export type ReconcileOutcome =
  | { readonly outcome: 'RECONCILED'; readonly status: TerminalStatus }
  | { readonly outcome: 'SEQUENCE'; readonly latestSeq: number }
  | { readonly outcome: 'LIVE' | 'NOT_ACTIVE' | RepositoryFailure };

export type CompareBegin =
  | { readonly outcome: 'OK'; readonly identity: string }
  | {
      readonly outcome:
        'NOT_FOUND' | 'NOT_TERMINAL' | 'NO_MODEL' | 'PAUSED' | 'QUOTA' | 'BUSY' | 'TARGET_CAP' | RepositoryFailure;
    };

export type ReadOutcome<T> =
  { readonly outcome: 'OK'; readonly value: T } | { readonly outcome: 'NOT_FOUND' | 'RATE_LIMIT' | RepositoryFailure };

export interface RunEventsPage {
  readonly run: StoredRun;
  readonly events: readonly RunEvent[];
}

export interface RunEvidence extends RunEventsPage {
  readonly attempts: readonly AttemptInfo[];
  readonly candidates: readonly CandidateInfo[];
  readonly manual: readonly ManualComparison[];
  /** The stored report text, or null when the run ended without one. */
  readonly report: string | null;
}

export interface RunRepository {
  /** Fixed-window limit for an owner and for everyone, for requests that read nothing else. */
  rate(ownerHash: string, rule: RateRule): Promise<'OK' | 'RATE_LIMIT' | RepositoryFailure>;
  /** Whether that owner's count in this window still has room. It counts nothing. */
  rateAvailable(ownerHash: string, rule: RateRule): Promise<'OK' | 'RATE_LIMIT' | RepositoryFailure>;
  create(request: CreateRun): Promise<CreateOutcome>;
  /** Admission through the ledger's own accounting, together with the run's state. */
  admit(request: AdmitRequest, execution: AdmitExecution): Promise<Admission>;
  append(batch: AppendBatch): Promise<AppendOutcome>;
  /** Counts one target submission against the run and the contest, before it is made. */
  chargeTarget(lease: RunLease, limits: TargetLimits): Promise<ChargeOutcome>;
  control(lease: RunLease): Promise<ControlState | RepositoryFailure>;
  requestCancel(runId: string, ownerHash: string, nowIso: string, queued: Ending): Promise<CancelOutcome>;
  finalize(request: FinalizeRun): Promise<FinalizeOutcome>;
  reconcile(request: ReconcileRequest): Promise<ReconcileOutcome>;
  /** `rule` null: a server-internal reread that no client can repeat at will. */
  read(runId: string, ownerHash: string, rule: RateRule | null): Promise<ReadOutcome<StoredRun>>;
  readEvents(
    runId: string,
    ownerHash: string,
    after: number,
    rule: RateRule | null,
  ): Promise<ReadOutcome<RunEventsPage>>;
  readEvidence(runId: string, ownerHash: string, rule: RateRule | null): Promise<ReadOutcome<RunEvidence>>;
  compareBegin(runId: string, ownerHash: string, limits: CompareLimits): Promise<CompareBegin>;
  compareEnd(
    runId: string,
    identity: string,
    row: ManualComparison | null,
    nowIso: string,
  ): Promise<'OK' | 'LEASE_LOST' | RepositoryFailure>;
}

export interface TargetLimits {
  readonly budgetPhase: string;
  readonly runAttempts: number;
  readonly globalAttempts: number;
}

export interface CompareLimits {
  readonly maxManual: number;
  readonly globalAttempts: number;
  readonly leaseTtlMs: number;
}
