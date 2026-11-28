// Makes one executing run durable. The orchestrator records into memory; each `checkpoint` writes
// what is new in one fenced, atomic append. The first write that fails latches: the run is aborted
// and every later checkpoint rejects, so nothing paid or submitted can follow unrecorded state.
import { isSuccessful } from '../domain/experiment/observation';
import type { UiSnapshot, WorkflowMapping } from '../domain/experiment/ui';
import type { RunEvent, RunStatus, TerminalStatus } from '../domain/run/events';
import type { AttemptInfo, CandidateInfo, HoldoutPlanInfo } from '../domain/run/export';
import { NO_USAGE, withoutCost, type RunUsage } from '../domain/run/snapshot';
import { canTransition, isTerminalStatus } from '../domain/run/state';
import type { VerificationSummary } from '../domain/run/verification';
import type { RunLease } from '../ports/budget';
import type { FinalizeOutcome, RunPatch, RunRepository } from '../ports/run-repository';
import { endingFor } from './endings';
import type { EventRecorder } from './run-events';

/** What the orchestrator is given. */
export interface RunJournalSink {
  /** Resolves once everything recorded so far is durable. Rejects after any failed write. */
  checkpoint(): Promise<void>;
  discovered(snapshot: UiSnapshot, mapping: WorkflowMapping): void;
  candidate(candidate: CandidateInfo): void;
  attempt(attempt: AttemptInfo): void;
  holdoutPlan(plan: HoldoutPlanInfo): void;
  verificationProgress(summary: VerificationSummary): void;
}

/** For tests and callers that keep a run in memory only. */
export const NO_JOURNAL: RunJournalSink = Object.freeze({
  checkpoint: () => Promise.resolve(),
  discovered: () => undefined,
  candidate: () => undefined,
  attempt: () => undefined,
  holdoutPlan: () => undefined,
  verificationProgress: () => undefined,
});

/** Carries a code only. Nothing stored or sent is copied into it. */
export class DurabilityError extends Error {
  override readonly name = 'DurabilityError';
  constructor(readonly code: string) {
    super(`state could not be recorded: ${code}`);
  }
}

/** Shorter strings would match by chance; the challenge token and every secret are far longer. */
const MIN_SECRET_CHARS = 12;

export const holdsSecret = (text: string, secrets: readonly string[]): boolean =>
  secrets.some((secret) => secret.length >= MIN_SECRET_CHARS && text.includes(secret));

/** Gateway cost is never stored where a route could read it. */
const publicEvent = (event: RunEvent): RunEvent =>
  event.type === 'usage_updated' ? { ...event, payload: withoutCost(event.payload) } : event;

const isEnding = (event: RunEvent): boolean =>
  event.type === 'run_ended' || (event.type === 'stage_changed' && isTerminalStatus(event.payload.status));

export interface RunJournalOptions {
  readonly repository: RunRepository;
  readonly lease: RunLease;
  readonly events: EventRecorder;
  /** Values that must never reach storage. */
  readonly secrets: readonly string[];
  /** A cancel was seen in storage. */
  readonly onCancel: () => void;
  /** State can no longer be recorded. */
  readonly onFailure: () => void;
  readonly now: () => number;
}

export interface FinalState {
  readonly ownerHash: string;
  readonly status: TerminalStatus;
  readonly errorCode: string | null;
  readonly usage: RunUsage;
  readonly verification: VerificationSummary | null;
  readonly limitations: readonly string[];
  readonly report: string;
}

export function createRunJournal(options: RunJournalOptions) {
  const { repository, lease, events, secrets, now } = options;
  const attempts: AttemptInfo[] = [];
  const candidates: CandidateInfo[] = [];
  const costs: { reservationId: string; microUsd: number }[] = [];
  const candidateIds = new Set<string>();
  let extras: Pick<RunPatch, 'uiSnapshot' | 'mapping' | 'holdoutPlan' | 'verification'> = {};
  /** Events already durable, which is also the stored latest sequence number. */
  let committed = 0;
  let rev = 0;
  /** Admission already set this state. */
  let status: RunStatus = 'DISCOVERING';
  let round = 0;
  let counterexamples = 0;
  let validTraining = 0;
  let usage: RunUsage = NO_USAGE;
  let failure: DurabilityError | null = null;
  let lastContact = now();
  let queue: Promise<void> = Promise.resolve();

  const fail = (code: string): DurabilityError => {
    if (!failure) {
      failure = new DurabilityError(code);
      options.onFailure();
    }
    return failure;
  };

  async function flush(): Promise<void> {
    if (failure) throw failure;
    const unwritten = events.events().slice(committed);
    const end = unwritten.findIndex(isEnding);
    // How a run ended is written only by finalization.
    const pending = (end < 0 ? unwritten : unwritten.slice(0, end)).map(publicEvent);
    const nothing =
      pending.length + attempts.length + candidates.length + costs.length === 0 && Object.keys(extras).length === 0;
    if (nothing) return;

    const patch: RunPatch = { ...extras };
    let freeze: Extract<RunEvent, { type: 'model_frozen' }>['payload'] | null = null;
    const next = { status, round, counterexamples, validTraining, usage };
    const nextCandidates = new Set(candidateIds);
    for (const event of pending) {
      if (event.type === 'stage_changed') {
        if (!canTransition(next.status, event.payload.status)) throw fail('BAD_TRANSITION');
        next.status = event.payload.status;
        next.round = event.payload.round;
        patch.status = next.status;
        patch.round = next.round;
      } else if (event.type === 'candidate_scored') {
        nextCandidates.add(event.payload.candidateId);
        patch.candidateCount = nextCandidates.size;
      } else if (event.type === 'counterexample') {
        next.counterexamples += 1;
        patch.counterexampleCount = next.counterexamples;
      } else if (event.type === 'experiment_result') {
        const { observation } = event.payload;
        if (observation.phase === 'TRAIN' && isSuccessful(observation)) {
          next.validTraining += 1;
          patch.validTrainingObservations = next.validTraining;
        }
      } else if (event.type === 'usage_updated') {
        next.usage = event.payload;
        patch.usage = next.usage;
      } else if (event.type === 'verification_progress') {
        patch.verification = event.payload.summary;
      } else if (event.type === 'model_frozen') {
        freeze = event.payload;
      }
    }

    const batch = {
      lease,
      expectedRev: rev,
      nowIso: new Date(now()).toISOString(),
      events: pending,
      attempts: [...attempts],
      candidates: [...candidates],
      patch,
      freeze: freeze as Parameters<RunRepository['append']>[0]['freeze'],
      privateCosts: [...costs],
    };
    if (holdsSecret(JSON.stringify(batch.events) + JSON.stringify([batch.attempts, batch.candidates, patch]), secrets)) {
      throw fail('LEAK_GUARD');
    }
    const sent = { attempts: attempts.length, candidates: candidates.length, costs: costs.length };
    const result = await repository.append(batch);
    if (result.outcome !== 'OK') throw fail(result.outcome);

    lastContact = now();
    committed += pending.length;
    rev += 1;
    attempts.splice(0, sent.attempts);
    candidates.splice(0, sent.candidates);
    costs.splice(0, sent.costs);
    extras = {};
    ({ status, round, counterexamples, validTraining, usage } = next);
    for (const id of nextCandidates) candidateIds.add(id);
    if (result.cancelRequested) options.onCancel();
  }

  const checkpoint = (): Promise<void> => {
    // One write at a time, in the order asked for.
    const run = queue.then(flush);
    queue = run.catch(() => undefined);
    return run;
  };

  const sink: RunJournalSink = {
    checkpoint,
    discovered(snapshot, mapping) {
      extras = { ...extras, uiSnapshot: snapshot, mapping };
    },
    candidate(candidate) {
      candidates.push(candidate);
    },
    attempt(attempt) {
      attempts.push(attempt);
    },
    holdoutPlan(plan) {
      extras = { ...extras, holdoutPlan: plan };
    },
    verificationProgress(summary) {
      extras = { ...extras, verification: summary };
    },
  };

  return {
    ...sink,
    fail,
    privateCost(reservationId: string, microUsd: number) {
      costs.push({ reservationId, microUsd });
    },
    /** Called after any other successful exchange with storage. */
    touched() {
      lastContact = now();
    },
    get lastContact() {
      return lastContact;
    },
    get failure() {
      return failure;
    },
    get validTraining() {
      return validTraining;
    },
    get usage() {
      return usage;
    },

    /**
     * Ends the run: its final events, report, budget release and lease, in one script. Tried once.
     * Only a refusal that wrote nothing because of the sequence number is asked again.
     */
    async finalize(final: FinalState): Promise<FinalizeOutcome> {
      let latestSeq = committed;
      const attempt = () =>
        repository.finalize({
          lease,
          ownerHash: final.ownerHash,
          nowIso: new Date(now()).toISOString(),
          firstSeq: latestSeq + 1,
          computed: endingFor(lease.runId, latestSeq, round, final.status, final.errorCode, now()),
          cancelled: endingFor(lease.runId, latestSeq, round, 'CANCELLED', 'CANCELLED', now()),
          usage: withoutCost(final.usage),
          verification: final.verification,
          limitations: final.limitations,
          report: final.report,
        });
      const first = await attempt();
      if (first.outcome !== 'SEQUENCE') return first;
      latestSeq = first.latestSeq;
      return attempt();
    },
  };
}

export type RunJournal = ReturnType<typeof createRunJournal>;
