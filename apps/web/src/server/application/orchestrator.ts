// The deterministic run (docs/04): agents choose, this code validates, runs the tools, enforces
// the limits, ranks, freezes and verifies. It knows no target: it is given browser sessions and
// works only with snapshots, IDs, domain inputs and recorded evidence. It has no HTTP or UI.
import { randomUUID } from 'node:crypto';
import {
  buildDiscoveryContext,
  buildEvidenceContext,
  createEvidenceAliases,
  REQUESTED_BATCH,
  type EvidenceContext,
} from '../agents/context';
import type { AgentRole } from '../config/models';
import { abortCode, isTargetRefusal } from '../domain/experiment/failures';
import { isSuccessful, type ObservationPhase, type SuccessfulObservation } from '../domain/experiment/observation';
import type { UiSnapshot, WorkflowMapping } from '../domain/experiment/ui';
import { predictCents } from '../domain/pricing/evaluate';
import { nextBoundaryProbe } from '../domain/pricing/boundary-probe';
import { fitRuleModel } from '../domain/pricing/fit-rule-model';
import { inputFingerprint, type ExperimentInput } from '../domain/pricing/experiment-input';
import type { ValidRuleModel } from '../domain/pricing/rule-model';
import { rankCandidates, type CandidateProposal, type RankedCandidate, type Ranking } from '../domain/pricing/scoring';
import type { RunEvent, TerminalStatus } from '../domain/run/events';
import { correctionNote, MAX_RECORDED_CANDIDATES } from '../domain/threshold-fit';
import type { BrowserPort } from '../ports/browser';
import { createAgentSession, type DispatchRecord } from './agent-session';
import type { AttemptRecord } from './evidence-log';
import type { AgentModel } from './budgeted-model';
import { AttemptBudget, ExperimentRun, HOLDOUT_RESERVE, MAX_TARGET_ATTEMPTS } from './experiment-run';
import { MAX_BATCH_INPUTS, type BatchReport } from './experiment-runner';
import { createExperimentTools, type ExperimentTools } from './experiment-tools';
import type { EventRecorder } from './run-events';
import { NO_JOURNAL, type RunJournalSink } from './run-journal';
import { verifyFrozenModel, type FrozenModel, type VerificationReport } from './verifier';

export interface RunLimits {
  readonly maxModelCalls: number;
  readonly maxTokens: number;
  readonly maxRounds: number;
  readonly maxBatch: number;
  /** Submissions of the whole run, of which up to 30 are kept for holdout. */
  readonly maxTargetAttempts: number;
  readonly durationMs: number;
  /** Time kept back from inference so that verification can still run. */
  readonly verificationReserveMs: number;
}

/** docs/05: how many earlier training inputs are submitted again to look for nondeterminism. */
export const SELECTED_REPEATS = 3;

/** docs/05: the most inputs code submits to locate a model's amount thresholds. */
export const MAX_BOUNDARY_PROBES = 12;

/** The first, middle and last of the distinct observed inputs: fixed, so that a run can be replayed. */
export function selectRepeats(rows: readonly SuccessfulObservation[], limit: number): ExperimentInput[] {
  const count = Math.max(0, Math.min(limit, rows.length));
  const step = count > 1 ? (rows.length - 1) / (count - 1) : 0;
  return Array.from({ length: count }, (_, index) => rows[Math.round(index * step)]).flatMap((row) =>
    row ? [row.input] : [],
  );
}

export const DEFAULT_RUN_LIMITS: RunLimits = {
  maxModelCalls: 12,
  maxTokens: 40_000,
  maxRounds: 3,
  maxBatch: MAX_BATCH_INPUTS,
  maxTargetAttempts: MAX_TARGET_ATTEMPTS,
  durationMs: 180_000,
  verificationReserveMs: 45_000,
};

/** Limits may be lowered, never raised. */
function runLimits(requested: Partial<RunLimits> = {}): RunLimits {
  const limits = { ...DEFAULT_RUN_LIMITS, ...requested };
  for (const key of Object.keys(DEFAULT_RUN_LIMITS) as (keyof RunLimits)[]) {
    if (key !== 'verificationReserveMs') limits[key] = Math.min(limits[key], DEFAULT_RUN_LIMITS[key]);
    if (!Number.isInteger(limits[key]) || limits[key] < 0) throw new RangeError(`invalid run limit ${key}`);
  }
  if (limits.verificationReserveMs >= limits.durationMs) throw new RangeError('no time left for inference');
  return limits;
}

export interface OrchestratorDependencies {
  readonly runId: string;
  readonly model: AgentModel;
  /** A new isolated session for one phase. The orchestrator closes every session it asks for. */
  readonly createBrowser: (phase: ObservationPhase) => BrowserPort;
  /** Cancellation by the caller. */
  readonly signal: AbortSignal;
  readonly events: EventRecorder;
  /** Where state is made durable. Every `checkpoint` is awaited, and a failed one ends the run. */
  readonly journal?: RunJournalSink;
  /** Server randomness, read only after the model is frozen. */
  readonly holdoutSeed: () => string;
  readonly limits?: Partial<RunLimits>;
  readonly now?: () => number;
  readonly timeoutSignal?: (ms: number) => AbortSignal;
  readonly newId?: () => string;
}

export interface CandidateRecord {
  readonly candidateId: string;
  readonly modelHash: string;
  readonly model: ValidRuleModel;
  /** The inference round that first proposed it. */
  readonly round: number;
  /** What the agent said the evidence leaves unresolved. Untrusted text. */
  readonly limitations: readonly string[];
}

export interface RankingRecord {
  readonly round: number;
  readonly after: 'PROPOSAL' | 'CHALLENGE' | 'EXPLORATION';
  readonly order: readonly { candidateId: string; matches: number; total: number; residualCents: number }[];
}

export interface Counterexample {
  readonly round: number;
  readonly candidateId: string;
  readonly observationId: string;
  readonly input: ExperimentInput;
  readonly predictedCents: number;
  readonly actualCents: number;
}

export interface ChallengeRecord {
  readonly round: number;
  readonly candidateId: string;
  readonly freshProbes: number;
  readonly mismatches: number;
  /** INCONCLUSIVE: no new input was observed, so nothing was tested. */
  readonly outcome: 'COUNTEREXAMPLE' | 'NO_COUNTEREXAMPLE' | 'INCONCLUSIVE';
}

export interface RevisionRecord {
  readonly round: number;
  readonly fromCandidateId: string;
  readonly newCandidateIds: readonly string[];
  /** Training observations the previous strongest candidate got wrong when the revision was asked for. */
  readonly openMismatches: number;
  readonly fitBefore: { matches: number; total: number };
  /** The strongest candidate after the revision, on the same evidence as `fitBefore`. */
  readonly fitAfter: { matches: number; total: number };
}

export interface FrozenRecord extends FrozenModel {
  readonly candidateId: string;
  readonly trainingFit: { readonly matches: number; readonly total: number };
  /** True when this exact model faced at least one new probe. */
  readonly challenged: boolean;
  readonly statement: string;
}

export interface RunReport {
  readonly runId: string;
  readonly status: TerminalStatus;
  readonly errorCode: string | null;
  /** Why inference ended before its natural end, or null. */
  readonly inferenceStop: string | null;
  readonly mapping: WorkflowMapping | null;
  readonly rounds: number;
  readonly candidates: readonly CandidateRecord[];
  readonly rankings: readonly RankingRecord[];
  readonly challenges: readonly ChallengeRecord[];
  readonly counterexamples: readonly Counterexample[];
  readonly revisions: readonly RevisionRecord[];
  readonly frozen: FrozenRecord | null;
  readonly verification: VerificationReport | null;
  readonly attempts: { readonly training: number; readonly adversarialFresh: number; readonly total: number };
  readonly dispatches: readonly DispatchRecord[];
  readonly usage: ReturnType<ReturnType<typeof createAgentSession>['usage']>;
  /** Reported tokens, plus the held bound for any dispatch whose usage is unknown. */
  readonly tokensCharged: number;
  readonly elapsedMs: number;
  readonly events: readonly RunEvent[];
  readonly droppedEvents: number;
}

export async function runInference(dependencies: OrchestratorDependencies): Promise<RunReport> {
  const { runId, createBrowser, signal: cancel, events } = dependencies;
  const limits = runLimits(dependencies.limits);
  const now = dependencies.now ?? Date.now;
  const newId = dependencies.newId ?? randomUUID;
  const timeoutSignal = dependencies.timeoutSignal ?? ((ms: number) => AbortSignal.timeout(ms));
  const startedAt = now();
  const elapsed = () => Math.max(0, now() - startedAt);
  const inferenceMs = limits.durationMs - limits.verificationReserveMs;
  const inferenceSignal = AbortSignal.any([cancel, timeoutSignal(inferenceMs)]);

  const journal = dependencies.journal ?? NO_JOURNAL;
  const run = new ExperimentRun({
    budget: new AttemptBudget({
      maxAttempts: limits.maxTargetAttempts,
      holdoutReserve: Math.min(HOLDOUT_RESERVE, limits.maxTargetAttempts),
    }),
  });
  const session = createAgentSession({
    model: dependencies.model,
    events,
    maxCalls: limits.maxModelCalls,
    maxTokens: limits.maxTokens,
  });
  const alias = createEvidenceAliases();
  const candidates = new Map<string, CandidateRecord>();
  const rankings: RankingRecord[] = [];
  const challenges: ChallengeRecord[] = [];
  const counterexamples: Counterexample[] = [];
  const revisions: RevisionRecord[] = [];
  let ranked: readonly RankedCandidate[] = [];
  let frozen: FrozenRecord | null = null;
  let verification: VerificationReport | null = null;
  let inferenceStop: string | null = null;
  let rounds = 0;
  let adversarialFresh = 0;
  /** The candidate code made by correcting an agent's one, if it made one. */
  let adjustment: { readonly candidateId: string; readonly note: string } | null = null;
  /** What discovery established. Verification requires the same form and mapping. */
  const seen: { snapshot: UiSnapshot | null; mapping: WorkflowMapping | null } = { snapshot: null, mapping: null };
  /** Read through functions: both can change while an operation is awaited. */
  const cancelled = (): boolean => cancel.aborted;
  const unstable = (): boolean => run.nondeterministic;
  const stoppedBy = (): string => inferenceStop ?? '';

  const stage = (status: Extract<RunEvent, { type: 'stage_changed' }>['payload']['status']) => {
    events.emit('stage_changed', { status, round: rounds });
  };

  const finish = (status: TerminalStatus, errorCode: string | null): RunReport => {
    const code = errorCode === null ? null : errorCode.slice(0, 80);
    stage(status);
    events.emit('run_ended', { status, errorCode: code });
    const training = run.evidence.observations('TRAIN').length;
    return {
      runId,
      status,
      errorCode: code,
      inferenceStop,
      mapping: seen.mapping,
      rounds,
      candidates: [...candidates.values()],
      rankings,
      challenges,
      counterexamples,
      revisions,
      frozen,
      verification,
      attempts: { training, adversarialFresh, total: run.budget.used },
      dispatches: session.dispatches(),
      usage: session.usage(),
      tokensCharged: session.tokensCharged,
      elapsedMs: elapsed(),
      events: events.events(),
      droppedEvents: events.dropped,
    };
  };

  /** Why no further inference step may start, or null. */
  const interrupted = (): string | null => {
    if (cancel.aborted) return abortCode(cancel);
    if (run.nondeterministic) return 'TARGET_NONDETERMINISTIC';
    if (inferenceSignal.aborted || elapsed() >= inferenceMs) return 'INFERENCE_TIME_EXHAUSTED';
    return null;
  };

  /** One row for each distinct input: a repeated one adds no evidence about the rules. */
  const successes = (): SuccessfulObservation[] => {
    const first = new Map<string, SuccessfulObservation>();
    for (const row of run.evidence.observations('TRAIN').filter(isSuccessful)) {
      const key = inputFingerprint(row.input);
      if (!first.has(key)) first.set(key, row);
    }
    return [...first.values()];
  };
  const failures = (): number => run.evidence.observations('TRAIN').filter((row) => !isSuccessful(row)).length;

  const recordAttempt =
    (correlationId: string | null) =>
    async (record: AttemptRecord): Promise<void> => {
      events.emit('experiment_result', { observation: record.observation, correlationId });
      journal.attempt({ observation: record.observation, attempt: record.attempt, purpose: record.purpose });
      await journal.checkpoint();
    };

  const evidenceContext = (role: EvidenceContext['role'], objective: string) => (repair?: string) =>
    buildEvidenceContext({
      role,
      objective,
      budget: {
        callsLeft: session.callsLeft,
        targetAttemptsLeft: run.budget.remaining('TRAIN'),
        batchMax: Math.min(
          role === 'hypothesis' ? limits.maxBatch : REQUESTED_BATCH[role],
          limits.maxBatch,
          run.budget.remaining('TRAIN'),
        ),
      },
      evidence: successes(),
      failedAttempts: failures(),
      candidates: ranked,
      counterexamples: ranked[0]?.score.mismatches ?? [],
      alias,
      ...(repair === undefined ? {} : { repair }),
    });

  const asProposals = (list: readonly RankedCandidate[]): CandidateProposal[] =>
    list.map(({ model, evidenceIds }) => ({ model, evidenceIds }));

  const idOf = (candidate: RankedCandidate): string => {
    const record = candidates.get(candidate.score.modelHash);
    if (!record) throw new Error('ranked candidate was never recorded');
    return record.candidateId;
  };

  /** Adopts a ranking the evaluator computed and reports each score. */
  const adopt = (ranking: Ranking, after: RankingRecord['after']) => {
    ranked = ranking.ranked;
    rankings.push({
      round: rounds,
      after,
      order: ranked.map((candidate) => ({
        candidateId: idOf(candidate),
        matches: candidate.score.exactMatches,
        total: candidate.score.total,
        residualCents: candidate.score.totalAbsoluteResidualCents,
      })),
    });
    announceScores();
  };

  const announceScores = () => {
    for (const candidate of ranked) {
      events.emit('candidate_scored', {
        candidateId: idOf(candidate),
        model: candidate.model,
        matches: candidate.score.exactMatches,
        valid: candidate.score.total,
        totalResidualCents: candidate.score.totalAbsoluteResidualCents,
        complexity: candidate.score.complexity,
        evidenceIds: candidate.evidenceIds,
      });
    }
  };

  const rerank = (tools: ExperimentTools, after: RankingRecord['after']) => {
    if (ranked.length === 0 || run.nondeterministic) return;
    const result = tools.evaluateCandidates(asProposals(ranked));
    if (result.ok) adopt(result.value, after);
  };

  type Executed = Extract<BatchReport, { status: 'COMPLETED' | 'STOPPED' }>;

  /** One agent step that ends in a real batch, observed through the browser tools. */
  async function probe(
    tools: ExperimentTools,
    role: Extract<AgentRole, 'experiment' | 'adversarial'>,
    objective: string,
    options: { mayRepair?: () => boolean } = {},
  ): Promise<{ ok: true; report: Executed } | { ok: false; code: string; stop: boolean }> {
    if (run.budget.remaining('TRAIN') <= 0) return { ok: false, code: 'BUDGET_EXCEEDED', stop: true };
    const step = await session.ask({
      role,
      signal: inferenceSignal,
      ...options,
      build: evidenceContext(role, objective),
      accept: (decision) =>
        decision.action === 'propose_batch' && decision.args.inputs.length <= limits.maxBatch
          ? { ok: true, value: decision.args.inputs }
          : { ok: false, code: 'BATCH_TOO_LARGE' },
    });
    if (!step.ok) return step;
    const late = interrupted();
    if (late !== null) return { ok: false, code: late, stop: true };

    // Each observation is recorded, and durable, before the next submission or model decision.
    const result = await tools.proposeBatch(
      { inputs: step.value, purpose: step.decision.purpose },
      inferenceSignal,
      recordAttempt(step.correlationId),
    );
    if (!result.ok) return { ok: false, code: result.error.code, stop: true };
    const report = result.value;
    if (report.status === 'REJECTED') return { ok: false, code: 'INVALID_INPUT', stop: false };
    return { ok: true, report };
  }

  async function propose(tools: ExperimentTools): Promise<{ ok: true } | { ok: false; code: string }> {
    const previous = ranked;
    const leader = previous[0];
    const given = leader?.score.mismatches.length ?? 0;
    const step = await session.ask({
      role: 'hypothesis',
      signal: inferenceSignal,
      build: evidenceContext(
        'hypothesis',
        leader && given > 0
          ? 'revise the model so that it also explains every counterexample'
          : 'propose the simplest model that reproduces every observed price',
      ),
      accept: (decision) => {
        if (decision.action !== 'propose_models') return { ok: false, code: 'SCHEMA_INVALID' };
        const proposals = decision.args.candidates;
        // The evaluator validates and scores; the agent's own claims are never used.
        const result = tools.evaluateCandidates([...asProposals(previous), ...proposals]);
        if (!result.ok) return { ok: false, code: result.error.code };
        const unusable = new Set(
          result.value.rejected
            .filter((entry) => entry.reason === 'INVALID_MODEL' || entry.reason === 'INVALID_EVIDENCE')
            .map((entry) => entry.proposalIndex - previous.length),
        );
        if (unusable.size >= proposals.length) return { ok: false, code: 'INVALID_MODEL' };
        return { ok: true, value: { ranking: result.value, proposals } };
      },
    });
    if (!step.ok) return { ok: false, code: step.code };

    const added: string[] = [];
    for (const entry of step.value.ranking.ranked) {
      const hash = entry.score.modelHash;
      if (candidates.has(hash)) continue;
      const candidateId = newId();
      const proposal = step.value.proposals[entry.proposalIndex - previous.length];
      const stated = proposal?.limitations ?? [];
      candidates.set(hash, { candidateId, modelHash: hash, model: entry.model, round: rounds, limitations: stated });
      journal.candidate({
        candidateId,
        modelHash: hash,
        model: entry.model,
        round: rounds,
        agentStatedLimitations: [...stated],
      });
      added.push(candidateId);
    }
    adopt(step.value.ranking, 'PROPOSAL');
    await journal.checkpoint();
    const best = ranked[0];
    if (leader && best && given > 0 && added.length > 0) {
      revisions.push({
        round: rounds,
        fromCandidateId: idOf(leader),
        newCandidateIds: added,
        openMismatches: given,
        fitBefore: { matches: leader.score.exactMatches, total: leader.score.total },
        fitAfter: { matches: best.score.exactMatches, total: best.score.total },
      });
    }
    return { ok: true };
  }

  /** Adversarial probes against the strongest candidate. Returns whether another round is justified. */
  async function challenge(tools: ExperimentTools): Promise<boolean> {
    const target = ranked[0];
    if (!target) return false;
    const candidateId = idOf(target);
    const outcome = await probe(tools, 'adversarial', 'find a real input that C1 predicts wrongly');
    if (!outcome.ok) {
      inferenceStop = outcome.code;
      events.emit('warning', { code: 'CHALLENGE_BLOCKED', message: 'the strongest candidate was not challenged' });
      return false;
    }
    let fresh = 0;
    let mismatches = 0;
    for (const entry of outcome.report.results) {
      // A cached answer is evidence the model was already fitted against, not a new test.
      if (entry.outcome !== 'OBSERVED' || entry.actualCents === null) continue;
      const observationId = entry.observationIds.at(-1);
      if (observationId === undefined) continue;
      fresh += 1;
      const predictedCents = predictCents(target.model, entry.input);
      if (predictedCents === entry.actualCents) continue;
      mismatches += 1;
      const found = {
        round: rounds,
        candidateId,
        observationId,
        input: entry.input,
        predictedCents,
        actualCents: entry.actualCents,
      };
      counterexamples.push(found);
      events.emit('counterexample', {
        candidateId,
        observationId,
        predictedCents,
        actualCents: entry.actualCents,
      });
    }
    adversarialFresh += fresh;
    const verdict = mismatches > 0 ? 'COUNTEREXAMPLE' : fresh > 0 ? 'NO_COUNTEREXAMPLE' : 'INCONCLUSIVE';
    challenges.push({ round: rounds, candidateId, freshProbes: fresh, mismatches, outcome: verdict });
    if (verdict === 'INCONCLUSIVE') {
      events.emit('warning', { code: 'NO_FRESH_PROBE', message: 'no new input was observed; nothing was tested' });
    }
    rerank(tools, 'CHALLENGE');
    await journal.checkpoint();
    if (outcome.report.stopReason !== null) {
      inferenceStop = outcome.report.stopReason;
      return false;
    }
    return mismatches > 0 || (ranked[0]?.score.mismatches.length ?? 0) > 0;
  }

  /**
   * A few real second submissions of inputs already observed, compared exactly. They are counted,
   * stored and kept like any other attempt. A different price ends the run; matching prices do not
   * show that the target is deterministic. Returns why inference must stop, or null.
   */
  async function checkDeterminism(tools: ExperimentTools): Promise<string | null> {
    // Never more than half of what is left: the agents' own experiments come first.
    const room = Math.floor(run.budget.remaining('TRAIN') / 2);
    for (const input of selectRepeats(successes(), Math.min(SELECTED_REPEATS, room))) {
      const blocked = interrupted();
      if (blocked !== null) return blocked;
      const result = await tools.repeatInput(
        { input, purpose: 'determinism repeat' },
        inferenceSignal,
        recordAttempt(null),
      );
      if (!result.ok) return result.error.code;
      const report = result.value;
      if (report.status === 'STOPPED') return report.stopReason;
    }
    return interrupted();
  }

  /** Discover, collect, then infer and challenge. A returned code ends the run before any model. */
  async function infer(tools: ExperimentTools): Promise<string | null> {
    stage('DISCOVERING');
    await journal.checkpoint();
    const inspected = await tools.inspectUi(inferenceSignal);
    if (!inspected.ok) return inspected.error.code;
    const snapshot = inspected.value;
    seen.snapshot = snapshot;
    const discovered = await session.ask({
      role: 'discovery',
      signal: inferenceSignal,
      build: (repair) => buildDiscoveryContext(snapshot, repair),
      accept: async (decision) => {
        if (decision.action !== 'select_mapping') return { ok: false, code: 'SCHEMA_INVALID' };
        const selected = await tools.selectMapping(decision.args.mapping);
        return selected.ok ? { ok: true, value: selected.value } : { ok: false, code: selected.error.code };
      },
    });
    if (!discovered.ok) {
      return discovered.code === 'AGENT_UNSUPPORTED' ? 'TARGET_UNSUPPORTED' : discovered.code;
    }
    seen.mapping = discovered.value;
    journal.discovered(snapshot, discovered.value);
    await journal.checkpoint();

    stage('COLLECTING');
    let blocked = interrupted();
    if (blocked !== null) return blocked;
    const first = await probe(tools, 'experiment', 'collect the first informative observations');
    if (!first.ok) return first.code;
    if (successes().length === 0) return first.report.stopReason ?? 'INSUFFICIENT_EVIDENCE';
    if (first.report.stopReason !== null) inferenceStop = first.report.stopReason;
    else inferenceStop = await checkDeterminism(tools);

    while (rounds < limits.maxRounds && inferenceStop === null) {
      blocked = interrupted();
      if (blocked !== null) {
        inferenceStop = blocked;
        break;
      }
      rounds += 1;
      stage('INFERRING');
      const proposed = await propose(tools);
      if (!proposed.ok) {
        inferenceStop = proposed.code;
        break;
      }
      blocked = interrupted();
      if (blocked !== null) {
        inferenceStop = blocked;
        break;
      }
      stage('CHALLENGING');
      const justified = await challenge(tools);
      // With no mismatch there is nothing to revise, and none is forced.
      if (!justified || rounds >= limits.maxRounds || interrupted() !== null) break;

      // Optional: only while a revision and a further challenge would still fit afterwards.
      const optionalFits = () => session.canPlan(['experiment', 'hypothesis', 'adversarial']);
      if (run.budget.remaining('TRAIN') > 0 && optionalFits()) {
        stage('COLLECTING');
        // A repair of this optional step is held to the same condition.
        const more = await probe(tools, 'experiment', 'collect observations that separate the candidates', {
          mayRepair: optionalFits,
        });
        if (more.ok) {
          rerank(tools, 'EXPLORATION');
          if (more.report.stopReason !== null) inferenceStop = more.report.stopReason;
        } else if (more.stop) {
          inferenceStop = more.code;
        }
      }
    }
    return null;
  }

  /**
   * Before anything is frozen, code locates the strongest model's amount thresholds with real
   * submissions, halving the gap between what it has seen on either side (docs/05). No agent and no
   * model call. Each is a charged, stored training attempt, and the holdout reserve is untouched.
   * A first correction, kept only in memory, lets prices be read where a value is still wrong.
   */
  async function locateThresholds(tools: ExperimentTools): Promise<void> {
    let submitted = 0;
    while (submitted < MAX_BOUNDARY_PROBES && run.budget.remaining('TRAIN') > 0 && interrupted() === null) {
      const leader = ranked[0];
      if (!leader) break;
      const observations = run.evidence.observations('TRAIN');
      const reading = fitRuleModel(leader.model, observations)?.model ?? leader.model;
      const input = nextBoundaryProbe(reading, observations);
      if (!input) break;
      const result = await tools.proposeBatch(
        { inputs: [input], purpose: 'boundary search by code' },
        inferenceSignal,
        recordAttempt(null),
      );
      if (!result.ok || result.value.status === 'REJECTED') break;
      // Only what reached the form counts: a halted session attempts nothing.
      const attempted = result.value.results.some((entry) => entry.observationIds.length > 0);
      if (attempted) submitted += 1;
      const { stopReason } = result.value;
      if (stopReason !== null) {
        // A refusal replaces any earlier reason, so that verification does not approach the target.
        if (isTargetRefusal(stopReason)) inferenceStop = stopReason;
        else inferenceStop ??= stopReason;
        break;
      }
      if (!attempted) break;
    }
    if (submitted === 0) return;
    events.emit('warning', {
      code: 'BOUNDARY_SEARCH',
      message: `code, not an agent, submitted ${submitted} input${submitted === 1 ? '' : 's'} to locate amount thresholds`,
    });
    rerank(tools, 'EXPLORATION');
    await journal.checkpoint();
  }

  /**
   * Before freezing, code may move the strongest candidate's amount thresholds, and change values of
   * its existing rules, so that it also fits training rows it missed (docs/05). It never adds a rule.
   * It sees training evidence only: no holdout input exists yet. No model and no target is called,
   * and the candidate it makes is named as code's own.
   */
  async function adjust(): Promise<void> {
    const parent = ranked[0];
    if (!parent || parent.score.mismatches.length === 0 || candidates.size >= MAX_RECORDED_CANDIDATES) return;
    const observations = run.evidence.observations('TRAIN');
    const fit = fitRuleModel(parent.model, observations);
    if (!fit) return;
    const explained = parent.score.mismatches.map((entry) => entry.observationId).filter((id) => fit.matched.has(id));
    const evidenceIds = [...new Set([...explained, ...parent.evidenceIds])].slice(0, 70);
    const ranking = rankCandidates([{ model: fit.model, evidenceIds }, ...asProposals(ranked)], observations);
    const top = ranking.ranked[0];
    if (!top || top.proposalIndex !== 0 || candidates.has(top.score.modelHash)) return;
    const record = { candidateId: newId(), modelHash: top.score.modelHash, model: top.model, round: rounds };
    candidates.set(record.modelHash, { ...record, limitations: [] });
    journal.candidate({ ...record, agentStatedLimitations: [] });
    ranked = ranking.ranked;
    const note = correctionNote(fit.thresholds, fit.values);
    adjustment = { candidateId: record.candidateId, note };
    events.emit('warning', { code: 'THRESHOLD_ADJUSTED', message: note });
    announceScores();
    await journal.checkpoint();
  }

  const freeze = (): FrozenRecord | null => {
    const best = ranked[0];
    if (!best) return null;
    const candidateId = idOf(best);
    const own = challenges.filter((entry) => entry.candidateId === candidateId && entry.freshProbes > 0);
    const probes = own.reduce((sum, entry) => sum + entry.freshProbes, 0);
    const code = adjustment?.candidateId === candidateId ? adjustment : null;
    const statement = code
      ? `${code.note} It matches ${best.score.exactMatches} of ${best.score.total} training observations and was not challenged afterwards.`
      : best.score.exactMatches < best.score.total
        ? `Best available model; it matches ${best.score.exactMatches} of ${best.score.total} training observations.`
        : probes === 0
          ? 'This model was not challenged with new inputs of its own.'
          : own.some((entry) => entry.mismatches > 0)
            ? 'A challenge of this model found a mismatch.'
            : `No counterexample was found in ${probes} new probes of this model. That is not proof that it is correct.`;
    const record: FrozenRecord = {
      candidateId,
      model: best.model,
      modelHash: best.score.modelHash,
      trainingFit: { matches: best.score.exactMatches, total: best.score.total },
      challenged: probes > 0,
      statement,
    };
    events.emit('model_frozen', { modelHash: record.modelHash, model: record.model });
    return record;
  };

  events.emit('run_started', { mode: 'ui' });

  const training = createBrowser('TRAIN');
  let endedEarly: string | null;
  try {
    const tools = createExperimentTools(run, training);
    endedEarly = await infer(tools);
    // A target that refused or throttled this session is asked nothing further (docs/08).
    if (endedEarly === null && !cancel.aborted && !isTargetRefusal(stoppedBy())) {
      await locateThresholds(tools);
    }
  } finally {
    await training.close();
  }

  if (cancel.aborted) return finish('CANCELLED', 'CANCELLED');
  const hasEvidence = successes().length > 0;
  // Two prices for one input: no model of this target means anything.
  if (run.nondeterministic) return finish(hasEvidence ? 'PARTIAL' : 'FAILED', 'TARGET_NONDETERMINISTIC');
  await adjust();
  frozen = freeze();
  const cause = endedEarly ?? inferenceStop;
  // A target that refused or throttled a session is not approached again with a new one (docs/08).
  if (cause !== null && isTargetRefusal(cause)) return finish(hasEvidence ? 'PARTIAL' : 'FAILED', cause);
  const { snapshot, mapping } = seen;
  if (!frozen || !mapping || !snapshot) {
    return finish(hasEvidence ? 'PARTIAL' : 'FAILED', cause ?? 'NO_VALID_MODEL');
  }

  stage('VERIFYING');
  if (challenges.length === 0) {
    events.emit('warning', { code: 'CHALLENGE_BLOCKED', message: 'verifying without any adversarial test' });
  }
  // The frozen model and its hash are durable before any holdout input exists. If this write
  // fails, nothing is verified.
  await journal.checkpoint();
  const remaining = limits.durationMs - elapsed();
  if (remaining <= 0) return finish('PARTIAL', 'DEADLINE_EXCEEDED');
  const holdout = createBrowser('HOLDOUT');
  try {
    verification = await verifyFrozenModel({
      run,
      browser: holdout,
      snapshot,
      mapping,
      frozen,
      seed: dependencies.holdoutSeed,
      signal: AbortSignal.any([cancel, timeoutSignal(remaining)]),
      onPlan: async (plan) => {
        journal.holdoutPlan(plan);
        await journal.checkpoint();
      },
      onAttempt: recordAttempt(null),
      onResult: async (summary) => {
        journal.verificationProgress(summary);
        if (summary.attempted % 5 === 0) events.emit('verification_progress', { summary });
        await journal.checkpoint();
      },
    });
  } finally {
    await holdout.close();
  }
  events.emit('verification_progress', { summary: verification.summary });

  if (cancelled()) return finish('CANCELLED', 'CANCELLED');
  if (unstable()) return finish('PARTIAL', 'TARGET_NONDETERMINISTIC');
  if (!verification.summary.sufficientEvidence) {
    return finish('PARTIAL', verification.stopReason ?? 'INSUFFICIENT_EVIDENCE');
  }
  // Inference that was cut off is incomplete work, however well the frozen model then verified.
  if (cause !== null) return finish('PARTIAL', cause);
  // COMPLETE means every required stage ran, not that the model is accurate.
  if (!challenges.some((entry) => entry.freshProbes > 0)) return finish('PARTIAL', 'CHALLENGE_NOT_COMPLETED');
  return finish('COMPLETE', null);
}
