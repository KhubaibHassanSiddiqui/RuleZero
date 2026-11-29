// What the workspace shows, derived from the persisted snapshot, events and export. Nothing here
// invents a transition, evaluates a rule model or joins records except by an ID they carry.
import type { EventPayload, RunEvent, RunStatus } from '../../shared/contract/events';
import type { AnyInput, AnyModel } from '../../shared/contract/any-domain';
import { sortAmount } from './presentation';
import type { RunExport } from '../../shared/contract/export';
import type { AnyObservation, ObservationPhase } from '../../shared/contract/observation';
import type { RunSnapshot } from '../../shared/contract/snapshot';
import { LOW_MATCH_BELOW, type VerificationSummary } from '../../shared/contract/verification-summary';
import { sameModel } from './rules-text';
import { isTerminal, STAGES } from './status';

type EventOf<T extends RunEvent['type']> = Extract<RunEvent, { type: T }>;

export const eventsOfType = <T extends RunEvent['type']>(events: readonly RunEvent[], type: T): EventOf<T>[] =>
  events.filter((event): event is EventOf<T> => event.type === type);

// ---- Stage rail ----

export type StageState =
  | 'unstarted'
  | 'active'
  | 'completed'
  /** The stage during or after which a run that did not complete came to an end. */
  | 'stopped';

export interface RailStage {
  readonly status: RunStatus;
  readonly label: string;
  readonly state: StageState;
  /** The rounds in which the stage was entered, in order, without repeats. */
  readonly rounds: readonly number[];
  readonly visits: number;
}

export function buildRail(snapshot: RunSnapshot | null, events: readonly RunEvent[]): RailStage[] {
  const changes = eventsOfType(events, 'stage_changed');
  const stageStatuses = new Set<RunStatus>(STAGES.map((stage) => stage.status));
  const lastStage = changes.filter((event) => stageStatuses.has(event.payload.status)).at(-1)?.payload.status;
  const status = snapshot?.status ?? null;
  return STAGES.map(({ status: stage, label }) => {
    const entered = changes.filter((event) => event.payload.status === stage);
    const visits = entered.length;
    const rounds = [...new Set(entered.map((event) => event.payload.round))];
    let state: StageState = visits > 0 ? 'completed' : 'unstarted';
    if (status === stage) state = 'active';
    else if (visits > 0 && stage === lastStage && status !== null && isTerminal(status) && status !== 'COMPLETE') {
      state = 'stopped';
    }
    return { status: stage, label, state, rounds, visits };
  });
}

// ---- Models, candidates and probes ----

/** Correlation IDs of adversarial decisions: their tool results are the adversarial probes. */
export const adversarialCorrelations = (events: readonly RunEvent[]): ReadonlySet<string> =>
  new Set(
    eventsOfType(events, 'agent_decision')
      .filter((event) => event.payload.role === 'adversarial')
      .map((event) => event.payload.correlationId),
  );

export const adversarialObservationIds = (events: readonly RunEvent[]): ReadonlySet<string> => {
  const adversarial = adversarialCorrelations(events);
  return new Set(
    eventsOfType(events, 'experiment_result')
      .filter((event) => event.payload.correlationId !== null && adversarial.has(event.payload.correlationId))
      .map((event) => event.payload.observation.id),
  );
};

export interface CounterexampleView {
  readonly candidateId: string;
  readonly observationId: string;
  readonly predictedCents: number;
  readonly actualCents: number;
}

export function counterexamplesOf(events: readonly RunEvent[], report: RunExport | null): CounterexampleView[] {
  const found = new Map<string, CounterexampleView>();
  const add = (entry: CounterexampleView) => found.set(`${entry.candidateId}|${entry.observationId}`, entry);
  for (const event of eventsOfType(events, 'counterexample')) add(event.payload);
  for (const entry of report?.counterexamples ?? []) add(entry);
  return [...found.values()];
}

export interface Score {
  readonly matches: number;
  readonly total: number;
  readonly totalResidualCents: number;
  readonly complexity: number;
  readonly evidenceIds: readonly string[];
}

export interface CandidateView {
  readonly candidateId: string;
  /** "Model A", "Model B"…, in the order they were first recorded. */
  readonly name: string;
  readonly model: AnyModel;
  readonly score: Score | null;
  /** From the export, or from the stage in force when it was first scored; null when unknown. */
  readonly round: number | null;
  readonly highestFit: boolean;
  /** First scored after a counterexample had been recorded. Not a recorded revision. */
  readonly afterCounterexample: boolean;
  readonly counterexamples: readonly CounterexampleView[];
  readonly frozen: boolean;
  /** Made by code moving thresholds, not proposed by an agent. */
  readonly adjustedByCode: boolean;
  /** Export only. */
  readonly modelHash: string | null;
  readonly limitations: readonly string[] | null;
  /** Export only: the recorded outcomes of challenges of this model. */
  readonly challenges: RunExport['challenges'];
  /** Export only: the recorded revision that started from, or produced, this model. */
  readonly revisedFrom: RunExport['revisions'];
  readonly revisionOf: RunExport['revisions'];
}

export const modelName = (index: number): string =>
  index < 26 ? `Model ${String.fromCharCode(65 + index)}` : `Model ${index + 1}`;

const betterThan = (a: Score, b: Score): number =>
  b.matches - a.matches || a.totalResidualCents - b.totalResidualCents || a.complexity - b.complexity;

export function candidatesOf(events: readonly RunEvent[], report: RunExport | null): CandidateView[] {
  interface Draft {
    model: AnyModel;
    score: Score | null;
    round: number | null;
    afterCounterexample: boolean;
    lastBatch: number;
  }
  const drafts = new Map<string, Draft>();
  let round = 0;
  let countered = false;
  /** Consecutive `candidate_scored` events come from one scoring of one evidence set. */
  let batch = 0;
  let inBatch = false;
  /** The first model scored for the first time after this warning is the one code made. */
  let adjusting = false;
  const byCode = new Set<string>();
  for (const event of events) {
    if (event.type !== 'candidate_scored') {
      if (event.type === 'warning' && event.payload.code === 'THRESHOLD_ADJUSTED') adjusting = true;
      inBatch = false;
      if (event.type === 'stage_changed') round = event.payload.round;
      if (event.type === 'counterexample') countered = true;
      continue;
    }
    if (!inBatch) batch += 1;
    inBatch = true;
    const { candidateId, model, matches, valid, totalResidualCents, complexity, evidenceIds } = event.payload;
    const previous = drafts.get(candidateId);
    if (adjusting && !previous) {
      byCode.add(candidateId);
      adjusting = false;
    }
    drafts.set(candidateId, {
      model,
      score: { matches, total: valid, totalResidualCents, complexity, evidenceIds },
      round: previous ? previous.round : round,
      afterCounterexample: previous ? previous.afterCounterexample : countered,
      lastBatch: batch,
    });
  }
  const recorded = new Map((report?.candidates ?? []).map((candidate) => [candidate.candidateId, candidate]));
  for (const candidate of recorded.values()) {
    const previous = drafts.get(candidate.candidateId);
    drafts.set(candidate.candidateId, {
      model: candidate.model,
      score: previous?.score ?? candidate.score,
      round: candidate.round,
      afterCounterexample: previous?.afterCounterexample ?? false,
      lastBatch: previous?.lastBatch ?? 0,
    });
  }

  // Compared only among the scores of the latest scoring: others may rest on less evidence.
  const latest = [...drafts.values()].filter((draft) => draft.lastBatch === batch && batch > 0);
  const best = latest
    .flatMap((draft) => (draft.score && draft.score.total > 0 ? [draft.score] : []))
    .sort(betterThan)[0];

  const frozenEvent = eventsOfType(events, 'model_frozen').at(-1)?.payload ?? null;
  const frozenModel = report?.frozen?.model ?? frozenEvent?.model ?? null;
  const frozenId = report?.frozen?.candidateId ?? null;
  const counterexamples = counterexamplesOf(events, report);

  return [...drafts.entries()].map(([candidateId, draft], index) => {
    const exported = recorded.get(candidateId);
    return {
      candidateId,
      name: modelName(index),
      model: draft.model,
      score: draft.score,
      round: draft.round,
      highestFit:
        best !== undefined && draft.lastBatch === batch && draft.score !== null && betterThan(draft.score, best) === 0,
      afterCounterexample: draft.afterCounterexample,
      counterexamples: counterexamples.filter((entry) => entry.candidateId === candidateId),
      frozen: frozenId !== null ? frozenId === candidateId : frozenModel !== null && sameModel(frozenModel, draft.model),
      adjustedByCode: byCode.has(candidateId),
      modelHash: exported?.modelHash ?? null,
      limitations: exported?.agentStatedLimitations ?? null,
      challenges: (report?.challenges ?? []).filter((entry) => entry.candidateId === candidateId),
      revisedFrom: (report?.revisions ?? []).filter((entry) => entry.fromCandidateId === candidateId),
      revisionOf: (report?.revisions ?? []).filter((entry) => entry.newCandidateIds.includes(candidateId)),
    };
  });
}

// ---- Evidence ----

/** A comparison made from this page. The reply does not state a duration or a timestamp. */
export interface PageComparison {
  readonly input: AnyInput;
  readonly outcome:
    | {
        readonly ok: true;
        readonly observationId: string;
        readonly actualCents: number;
        readonly predictedCents: number;
        readonly differenceCents: number;
        readonly match: boolean;
      }
    | { readonly ok: false; readonly code: string };
}

export interface EvidenceRow {
  readonly id: string;
  /** Position in the event order; null for rows not carried by an event. */
  readonly seq: number | null;
  readonly timestamp: string | null;
  readonly phase: ObservationPhase;
  readonly input: AnyInput;
  readonly status: 'OK' | 'ERROR';
  readonly actualCents: number | null;
  readonly errorCode: string | null;
  readonly durationMs: number | null;
  /** Export only. */
  readonly purpose: string | null;
  readonly attempt: 'FIRST' | 'RETRY' | 'REPEAT' | null;
  readonly adversarial: boolean;
  readonly counterexamples: readonly CounterexampleView[];
  /** Predicted and actual as the backend recorded them: holdout differences and manual rows. */
  readonly predictedCents: number | null;
  readonly differenceCents: number | null;
}

const baseRow = (observation: AnyObservation, seq: number | null): EvidenceRow => ({
  id: observation.id,
  seq,
  timestamp: observation.timestamp,
  phase: observation.phase,
  input: observation.input,
  status: observation.status,
  actualCents: observation.actualCents,
  errorCode: observation.errorCode,
  durationMs: observation.durationMs,
  purpose: null,
  attempt: null,
  adversarial: false,
  counterexamples: [],
  predictedCents: null,
  differenceCents: null,
});

export function evidenceRows(
  events: readonly RunEvent[],
  report: RunExport | null,
  fromPage: readonly PageComparison[] = [],
): EvidenceRow[] {
  const rows = new Map<string, EvidenceRow>();
  const adversarial = adversarialObservationIds(events);
  for (const event of eventsOfType(events, 'experiment_result')) {
    rows.set(event.payload.observation.id, baseRow(event.payload.observation, event.seq));
  }
  for (const entry of report?.observations ?? []) {
    const row = rows.get(entry.observation.id) ?? baseRow(entry.observation, null);
    rows.set(row.id, { ...row, purpose: entry.purpose, attempt: entry.attempt });
  }
  for (const entry of report?.manualComparisons ?? []) {
    rows.set(entry.observation.id, {
      ...baseRow(entry.observation, null),
      predictedCents: entry.predictedCents,
      differenceCents: entry.differenceCents,
    });
  }
  // A failed comparison has no observation ID in its reply, so it appears here only once exported.
  for (const { input, outcome } of fromPage) {
    if (!outcome.ok || rows.has(outcome.observationId)) continue;
    rows.set(outcome.observationId, {
      id: outcome.observationId,
      seq: null,
      timestamp: null,
      phase: 'MANUAL',
      input,
      status: 'OK',
      actualCents: outcome.actualCents,
      errorCode: null,
      durationMs: null,
      purpose: null,
      attempt: null,
      adversarial: false,
      counterexamples: [],
      predictedCents: outcome.predictedCents,
      differenceCents: outcome.differenceCents,
    });
  }
  const counterexamples = counterexamplesOf(events, report);
  const differences = new Map((report?.verification?.differences ?? []).map((entry) => [entry.observationId, entry]));
  return [...rows.values()].map((row) => {
    const difference = differences.get(row.id);
    return {
      ...row,
      adversarial: adversarial.has(row.id),
      counterexamples: counterexamples.filter((entry) => entry.observationId === row.id),
      ...(difference
        ? { predictedCents: difference.predictedCents, differenceCents: difference.differenceCents }
        : {}),
    };
  });
}

export type EvidenceFilter =
  | 'all'
  | 'training'
  | 'adversarial'
  | 'holdout'
  | 'manual'
  | 'successful'
  | 'failed'
  | 'counterexample';

export function matchesFilter(row: EvidenceRow, filter: EvidenceFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'training':
      return row.phase === 'TRAIN';
    case 'adversarial':
      return row.adversarial;
    case 'holdout':
      return row.phase === 'HOLDOUT';
    case 'manual':
      return row.phase === 'MANUAL';
    case 'successful':
      return row.status === 'OK';
    case 'failed':
      return row.status === 'ERROR';
    case 'counterexample':
      return row.counterexamples.length > 0;
  }
}

export type SortKey = 'order' | 'amount' | 'result' | 'duration' | 'status';
export interface Sort {
  readonly key: SortKey;
  readonly descending: boolean;
}

/** Stable: rows that compare equal keep their recorded order. Unknown values sort last. */
export function sortRows(rows: readonly EvidenceRow[], sort: Sort): EvidenceRow[] {
  const value = (row: EvidenceRow, index: number): number | null => {
    switch (sort.key) {
      case 'order':
        return index;
      case 'amount':
        return sortAmount(row.input);
      case 'result':
        return row.actualCents;
      case 'duration':
        return row.durationMs;
      case 'status':
        return row.status === 'OK' ? 0 : 1;
    }
  };
  return rows
    .map((row, index) => ({ row, index, value: value(row, index) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) {
        return a.value === b.value ? a.index - b.index : a.value === null ? 1 : -1;
      }
      const order = (a.value - b.value) * (sort.descending ? -1 : 1);
      return order || a.index - b.index;
    })
    .map((entry) => entry.row);
}

export const PAGE_SIZE = 20;

export function pageOf<T>(rows: readonly T[], page: number): { rows: readonly T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(Math.max(0, page), pages - 1);
  return { rows: rows.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE), page: current, pages };
}

// ---- Timeline ----

export type Role = EventPayload<'agent_decision'>['role'];

export type TimelineEntry =
  /** One agent decision with the tool results that carry its correlation ID. */
  | {
      readonly kind: 'decision';
      readonly seq: number;
      readonly timestamp: string;
      readonly decision: EventPayload<'agent_decision'>;
      readonly results: readonly EventOf<'experiment_result'>[];
    }
  /** Consecutive results with no agent decision: the independent verification. */
  | {
      readonly kind: 'results';
      readonly seq: number;
      readonly timestamp: string;
      readonly results: readonly EventOf<'experiment_result'>[];
    }
  | { readonly kind: 'event'; readonly seq: number; readonly timestamp: string; readonly event: RunEvent };

/** Chronological by `seq`. Usage updates are shown with the metrics instead. */
export function buildTimeline(events: readonly RunEvent[]): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  const decisions = new Map<string, { results: EventOf<'experiment_result'>[] }>();
  let open: { results: EventOf<'experiment_result'>[] } | null = null;
  for (const event of [...events].sort((a, b) => a.seq - b.seq)) {
    const { seq, timestamp } = event;
    if (event.type === 'usage_updated') continue;
    if (event.type === 'experiment_result') {
      const { correlationId } = event.payload;
      const owner = correlationId === null ? undefined : decisions.get(correlationId);
      if (owner) {
        owner.results.push(event);
        continue;
      }
      if (!open) {
        const results: EventOf<'experiment_result'>[] = [];
        open = { results };
        entries.push({ kind: 'results', seq, timestamp, results });
      }
      open.results.push(event);
      continue;
    }
    // A progress summary between two holdout results does not split their group.
    if (event.type !== 'verification_progress') open = null;
    if (event.type === 'agent_decision') {
      const results: EventOf<'experiment_result'>[] = [];
      decisions.set(event.payload.correlationId, { results });
      entries.push({ kind: 'decision', seq, timestamp, decision: event.payload, results });
      continue;
    }
    entries.push({ kind: 'event', seq, timestamp, event });
  }
  return entries;
}

// ---- Time ----

/** Measured from `run_started`, not from creation, which includes time spent queued. */
export function elapsedMs(snapshot: RunSnapshot | null, events: readonly RunEvent[], nowMs: number): number | null {
  const started = eventsOfType(events, 'run_started')[0]?.timestamp;
  if (started === undefined) return null;
  const ended = eventsOfType(events, 'run_ended').at(-1)?.timestamp ?? snapshot?.endedAt ?? null;
  if (ended === null && snapshot && isTerminal(snapshot.status)) return null;
  return Math.max(0, (ended === null ? nowMs : Date.parse(ended)) - Date.parse(started));
}

// ---- Verification verdict ----

export type VerdictKind =
  | 'not-started'
  | 'in-progress'
  /** The run ended with no holdout comparison. */
  | 'none'
  /** Comparisons were attempted and none gave a price: there is no accuracy, which is not 0%. */
  | 'no-valid'
  | 'insufficient'
  | 'low-match'
  /** High agreement, in a run that did not finish all of its work. */
  | 'incomplete-agreement'
  | 'agreed-on-sample';

export function verdictOf(status: RunStatus, summary: VerificationSummary | null): VerdictKind {
  if (summary === null) {
    if (isTerminal(status)) return 'none';
    return status === 'VERIFYING' ? 'in-progress' : 'not-started';
  }
  if (!isTerminal(status)) return 'in-progress';
  if (summary.accuracy === null) return 'no-valid';
  if (!summary.sufficientEvidence) return 'insufficient';
  if (summary.accuracy < LOW_MATCH_BELOW) return 'low-match';
  return status === 'COMPLETE' ? 'agreed-on-sample' : 'incomplete-agreement';
}

export const verificationOf = (snapshot: RunSnapshot | null, report: RunExport | null): VerificationSummary | null =>
  snapshot?.verification ?? report?.verification?.summary ?? null;
