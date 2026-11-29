// One discovery run over a registered application, in the general quote language: agents choose,
// this code validates, submits, ranks, challenges, freezes and verifies, under the same limits as a
// run in the first rule language. There is no Discovery model call: a registered form's controls come from the
// server's registry, and the browser confirms that the form still matches it.
import type { QuoteDomain, QuoteInput, ValidQuoteModel } from '../../shared/contract/quote-model';
import { buildQuoteContext, QUOTE_BATCH, quoteReplySchemas, type ReasoningRole } from '../agents/quote-agents';
import { createEvidenceAliases } from '../agents/context';
import {
  abortCode,
  BrowserFailure,
  isHaltingFailure,
  isTargetRefusal,
  isTransientFailure,
} from '../domain/experiment/failures';
import type { ObservationPhase } from '../domain/experiment/observation';
import { seededRng } from '../domain/pricing/holdout';
import { fitQuoteThresholds } from '../domain/quote/fit-quote-thresholds';
import {
  hashQuoteModel,
  predictMinor,
  QuoteOutOfRangeError,
  quoteFingerprint,
  quoteStratum,
  rankQuoteModels,
  sampleQuoteHoldout,
  type QuoteObservation,
  type QuoteScore,
} from '../domain/quote/quote';
import { LOW_MATCH_BELOW } from '../domain/run/verification';
import { adjustmentNote, MAX_RECORDED_CANDIDATES } from '../domain/threshold-fit';
import type { QuoteAttempt } from '../infrastructure/browser/registered-form-browser';
import { createAgentSession } from './agent-session';
import type { AgentModel } from './budgeted-model';
import { AttemptBudget, HOLDOUT_RESERVE, MAX_TARGET_ATTEMPTS } from './experiment-run';
import { DEFAULT_RUN_LIMITS, SELECTED_REPEATS, type RunLimits } from './orchestrator';
import type { EventRecorder } from './run-events';
import { NO_JOURNAL, type RunJournalSink } from './run-journal';
import type { EventPayload } from '../../shared/contract/events';
import type { AnyObservation } from '../../shared/contract/observation';
import {
  MIN_SUFFICIENT_COMPARISONS,
  verificationSummarySchema,
  type VerificationSummary,
} from '../../shared/contract/verification-summary';
import { randomUUID } from 'node:crypto';

/** The fewest valid holdout comparisons that support a result, as in the first rule language. */
export const MIN_VALID_HOLDOUT = 20;

export interface QuoteBrowser {
  inspect(signal: AbortSignal): Promise<void>;
  execute(input: QuoteInput, signal: AbortSignal): Promise<QuoteAttempt>;
  close(): Promise<void>;
}

export type QuoteAttemptKind = 'FIRST' | 'RETRY' | 'REPEAT';

export interface QuoteEvidence {
  readonly attempt: QuoteAttemptKind;
  readonly observation: QuoteAttempt;
}

export interface QuoteRunDependencies {
  readonly domain: QuoteDomain;
  readonly labels: Readonly<Record<string, string>>;
  readonly model: AgentModel;
  readonly createBrowser: (phase: ObservationPhase) => QuoteBrowser;
  readonly signal: AbortSignal;
  readonly events: EventRecorder;
  /** Where state is made durable. Every `checkpoint` is awaited, and a failed one ends the run. */
  readonly journal?: RunJournalSink;
  /** Read only after the model is frozen. */
  readonly holdoutSeed: () => string;
  /** Awaited after every submission, before anything else happens. */
  readonly onAttempt?: (evidence: QuoteEvidence) => Promise<void> | void;
  readonly limits?: Partial<RunLimits>;
  readonly now?: () => number;
}

export interface QuoteRunReport {
  readonly status: 'COMPLETE' | 'PARTIAL' | 'FAILED' | 'CANCELLED';
  readonly errorCode: string | null;
  readonly rounds: number;
  readonly candidates: readonly { candidateId: string; model: ValidQuoteModel; modelHash: string; round: number }[];
  readonly counterexamples: readonly { round: number; observationId: string; input: QuoteInput; predicted: number | null; actual: number }[];
  /** Each challenge names the model it was aimed at. */
  readonly challenges: readonly { round: number; modelHash: string; freshProbes: number; mismatches: number }[];
  readonly frozen: { model: ValidQuoteModel; modelHash: string; matches: number; total: number } | null;
  readonly verification: {
    readonly planned: number;
    readonly attempted: number;
    readonly valid: number;
    readonly passed: number;
    /** Null when no comparison was valid: never zero for unknown. */
    readonly accuracy: number | null;
    readonly lowMatch: boolean;
    readonly seed: string;
    readonly distribution: { stratified: number; boundary: number; uniform: number };
    readonly differences: readonly { observationId: string; input: QuoteInput; predicted: number | null; actual: number }[];
    readonly summary: VerificationSummary;
    readonly stopReason: string | null;
  } | null;
  readonly evidence: readonly QuoteEvidence[];
  /** What this run did that a reader of its result must be told. */
  readonly notes: readonly string[];
  readonly dispatches: ReturnType<ReturnType<typeof createAgentSession>['dispatches']>;
}

const PURPOSES = {
  FIRST: 'experiment',
  RETRY: 'experiment retry',
  REPEAT: 'determinism repeat',
  HOLDOUT: 'independent holdout',
} as const;

/** The saved and transmitted form of an attempt. */
export const toWire = ({ amount, ...rest }: QuoteAttempt): AnyObservation =>
  rest.status === 'OK' && amount !== null
    ? { ...rest, status: 'OK', actualCents: amount, errorCode: null }
    : { ...rest, status: 'ERROR', actualCents: null, errorCode: rest.errorCode ?? 'TARGET_UNSUPPORTED' };

export async function runQuoteInference(dependencies: QuoteRunDependencies): Promise<QuoteRunReport> {
  const { domain, labels, signal: cancel, events, createBrowser } = dependencies;
  const limits: RunLimits = { ...DEFAULT_RUN_LIMITS, ...dependencies.limits };
  const now = dependencies.now ?? Date.now;
  const startedAt = now();
  const inferenceMs = limits.durationMs - limits.verificationReserveMs;
  const inferenceSignal = AbortSignal.any([cancel, AbortSignal.timeout(inferenceMs)]);
  const attempts = Math.min(limits.maxTargetAttempts, MAX_TARGET_ATTEMPTS);
  const budget = new AttemptBudget({ maxAttempts: attempts, holdoutReserve: Math.min(HOLDOUT_RESERVE, attempts) });
  const session = createAgentSession({
    model: dependencies.model,
    events,
    maxCalls: Math.min(limits.maxModelCalls, DEFAULT_RUN_LIMITS.maxModelCalls),
    maxTokens: Math.min(limits.maxTokens, DEFAULT_RUN_LIMITS.maxTokens),
    replySchemas: quoteReplySchemas(domain),
  });
  const alias = createEvidenceAliases();

  const evidence: QuoteEvidence[] = [];
  const training = new Map<string, QuoteObservation>();
  const candidates = new Map<string, QuoteRunReport['candidates'][number]>();
  const journal = dependencies.journal ?? NO_JOURNAL;
  const counterexamples: QuoteRunReport['counterexamples'][number][] = [];
  const challenges: QuoteRunReport['challenges'][number][] = [];
  const notes: string[] = [];
  let best: { model: ValidQuoteModel; score: QuoteScore } | null = null;
  let frozen: QuoteRunReport['frozen'] = null;
  let verification: QuoteRunReport['verification'] = null;
  let rounds = 0;
  let nondeterministic = false;
  /** A failure after which the target may not be asked again in this phase. */
  let halted: string | null = null;

  const stage = (status: EventPayload<'stage_changed'>['status']) => {
    events.emit('stage_changed', { status, round: rounds });
  };

  const close = (status: QuoteRunReport['status'], errorCode: string | null) => {
    stage(status);
    events.emit('run_ended', { status, errorCode });
  };

  const report = (status: QuoteRunReport['status'], errorCode: string | null): QuoteRunReport => ({
    status,
    errorCode,
    rounds,
    candidates: [...candidates.values()],
    counterexamples,
    challenges,
    frozen,
    verification,
    evidence,
    notes,
    dispatches: session.dispatches(),
  });

  const finish = (status: QuoteRunReport['status'], errorCode: string | null): QuoteRunReport => {
    const code = errorCode === null ? null : errorCode.slice(0, 80);
    close(status, code);
    return report(status, code);
  };

  /* Read through functions: these change while an operation is awaited. */
  const leading = (): { model: ValidQuoteModel; score: QuoteScore } | null => best;
  const unstable = (): boolean => nondeterministic;
  const haltCode = (): string | null => halted;
  const cancelled = (): boolean => cancel.aborted;

  const interrupted = (): string | null => {
    if (cancel.aborted) return abortCode(cancel);
    if (nondeterministic) return 'TARGET_NONDETERMINISTIC';
    if (inferenceSignal.aborted || now() - startedAt >= inferenceMs) return 'INFERENCE_TIME_EXHAUSTED';
    return halted;
  };

  /** One input through the form: every attempt counted and kept, one retry for a passing fault. */
  async function submit(
    browser: QuoteBrowser,
    phase: ObservationPhase,
    input: QuoteInput,
    kind: QuoteAttemptKind,
    signal: AbortSignal,
    /** The agent decision that asked for this input; null for the code's own submissions. */
    correlationId: string | null = null,
  ): Promise<QuoteAttempt | null> {
    let attempt = kind;
    for (;;) {
      if (!budget.tryConsume(phase)) return null;
      let observation: QuoteAttempt;
      try {
        observation = await browser.execute(input, signal);
      } catch (error) {
        if (!(error instanceof BrowserFailure)) throw error;
        // Refused before anything was submitted: a refused charge, the deadline or a cancel. This
        // phase stops here, and the run still ends with its evidence and its report.
        halted = error.code;
        return null;
      }
      evidence.push({ attempt, observation });
      const wire = toWire(observation);
      events.emit('experiment_result', { observation: wire, correlationId });
      journal.attempt({ observation: wire, attempt, purpose: PURPOSES[phase === 'HOLDOUT' ? 'HOLDOUT' : attempt] });
      await journal.checkpoint();
      await dependencies.onAttempt?.({ attempt, observation });
      if (observation.status === 'OK') return observation;
      const code = observation.errorCode;
      if (code !== null && isHaltingFailure(code)) halted = code;
      if (attempt === 'RETRY' || code === null || !isTransientFailure(code) || signal.aborted) return observation;
      attempt = 'RETRY';
    }
  }

  /** Records a successful training price. A different price for a known input stops everything. */
  const learn = (observation: QuoteAttempt): boolean => {
    if (observation.status !== 'OK' || observation.amount === null) return false;
    const key = quoteFingerprint(domain, observation.input);
    const known = training.get(key);
    if (!known) {
      training.set(key, { id: observation.id, input: observation.input, actualMinor: observation.amount });
      return true;
    }
    if (known.actualMinor !== observation.amount) nondeterministic = true;
    return false;
  };

  const context = (role: ReasoningRole, objective: string) => (repair?: string) =>
    buildQuoteContext({
      role,
      objective,
      domain,
      labels,
      budget: {
        callsLeft: session.callsLeft,
        targetAttemptsLeft: budget.remaining('TRAIN'),
        batchMax: Math.min(role === 'hypothesis' ? limits.maxBatch : QUOTE_BATCH[role], budget.remaining('TRAIN')),
      },
      evidence: [...training.values()],
      best,
      alias,
      ...(repair === undefined ? {} : { repair }),
    });

  /** An agent chooses a batch; the form answers. Returns the observations new to training. */
  async function probe(
    browser: QuoteBrowser,
    role: 'experiment' | 'adversarial',
    objective: string,
  ): Promise<{ ok: true; fresh: QuoteObservation[] } | { ok: false; code: string }> {
    const step = await session.ask({
      role,
      signal: inferenceSignal,
      build: context(role, objective),
      accept: (decision) => {
        const args = decision.args as unknown as { inputs?: QuoteInput[] };
        return decision.action === 'propose_batch' && args.inputs
          ? { ok: true, value: args.inputs }
          : { ok: false, code: 'SCHEMA_INVALID' };
      },
    });
    if (!step.ok) return { ok: false, code: step.code };
    const fresh: QuoteObservation[] = [];
    for (const input of step.value) {
      if (interrupted() !== null) break;
      // A known input is answered from evidence: nothing is submitted for it.
      if (training.has(quoteFingerprint(domain, input))) continue;
      const observed = await submit(browser, 'TRAIN', input, 'FIRST', inferenceSignal, step.correlationId);
      if (observed === null) break;
      if (learn(observed)) {
        const row = training.get(quoteFingerprint(domain, input));
        if (row) fresh.push(row);
      }
    }
    return { ok: true, fresh };
  }

  async function checkDeterminism(browser: QuoteBrowser): Promise<void> {
    const rows = [...training.values()];
    const count = Math.min(SELECTED_REPEATS, rows.length, Math.floor(budget.remaining('TRAIN') / 2));
    const step = count > 1 ? (rows.length - 1) / (count - 1) : 0;
    for (let index = 0; index < count && interrupted() === null; index += 1) {
      const row = rows[Math.round(index * step)];
      if (!row) continue;
      const observed = await submit(browser, 'TRAIN', row.input, 'REPEAT', inferenceSignal);
      if (observed) learn(observed);
    }
  }

  /** Reports the current score of the strongest candidate. */
  const announce = () => {
    const leader = leading();
    const known = leader ? candidates.get(leader.score.modelHash) : undefined;
    if (!leader || !known) return;
    events.emit('candidate_scored', {
      candidateId: known.candidateId,
      model: leader.model,
      matches: leader.score.exactMatches,
      valid: leader.score.total,
      totalResidualCents: Math.min(100_000_000, leader.score.totalAbsoluteResidualMinor),
      complexity: Math.min(100, leader.score.complexity),
      evidenceIds: [...training.values()].slice(0, 70).map((row) => row.id),
    });
  };

  const rank = (proposals: readonly unknown[]) => {
    const rows = [...training.values()];
    const ranked = rankQuoteModels([...(best ? [best.model] : []), ...proposals], domain, rows);
    best = ranked[0] ?? best;
    return ranked;
  };

  async function infer(browser: QuoteBrowser): Promise<string | null> {
    try {
      await browser.inspect(inferenceSignal);
    } catch (error) {
      return error instanceof Error && 'code' in error ? String(error.code) : 'TARGET_UNSUPPORTED';
    }
    stage('COLLECTING');
    await journal.checkpoint();
    const first = await probe(browser, 'experiment', 'collect the first informative observations');
    if (!first.ok) return first.code;
    if (training.size === 0) return halted ?? 'INSUFFICIENT_EVIDENCE';
    await checkDeterminism(browser);

    while (rounds < limits.maxRounds) {
      const blocked = interrupted();
      if (blocked !== null) return blocked;
      rounds += 1;
      stage('INFERRING');
      const mismatched = best !== null && best.score.mismatches.length > 0;
      const proposed = await session.ask({
        role: 'hypothesis',
        signal: inferenceSignal,
        build: context(
          'hypothesis',
          mismatched
            ? 'revise the model so that it also explains every counterexample'
            : 'propose the simplest model that reproduces every observed price',
        ),
        accept: (decision) => {
          const args = decision.args as unknown as { candidates?: { model: unknown; evidenceIds: string[] }[] };
          const citable = new Set([...training.values()].map((row) => row.id));
          const usable = (args.candidates ?? []).filter(
            (candidate) =>
              candidate.evidenceIds.every((id) => citable.has(id)) &&
              rankQuoteModels([candidate.model], domain, [...training.values()]).length === 1,
          );
          return usable.length > 0
            ? { ok: true, value: usable.map((candidate) => candidate.model) }
            : { ok: false, code: 'INVALID_MODEL' };
        },
      });
      if (!proposed.ok) return proposed.code;
      for (const entry of rank(proposed.value)) {
        const modelHash = entry.score.modelHash;
        if (candidates.has(modelHash)) continue;
        const candidateId = randomUUID();
        candidates.set(modelHash, { candidateId, model: entry.model, modelHash, round: rounds });
        journal.candidate({ candidateId, modelHash, model: entry.model, round: rounds, agentStatedLimitations: [] });
      }
      announce();
      await journal.checkpoint();
      const leader = leading();
      if (!leader) return 'NO_VALID_MODEL';

      stage('CHALLENGING');
      const leaderId = candidates.get(leader.score.modelHash)?.candidateId ?? '';
      const challenged = await probe(browser, 'adversarial', 'find a real input that C1 predicts wrongly');
      if (!challenged.ok) {
        events.emit('warning', { code: 'CHALLENGE_BLOCKED', message: 'the strongest candidate was not challenged' });
        return challenged.code;
      }
      let mismatches = 0;
      for (const row of challenged.fresh) {
        let predicted: number | null = null;
        try {
          predicted = predictMinor(leader.model, domain, row.input);
        } catch (error) {
          if (!(error instanceof QuoteOutOfRangeError)) throw error;
        }
        if (predicted === row.actualMinor) continue;
        mismatches += 1;
        counterexamples.push({ round: rounds, observationId: row.id, input: row.input, predicted, actual: row.actualMinor });
        // A prediction that is no price at all is shown as zero, beside a warning that says so.
        if (predicted === null) {
          events.emit('warning', { code: 'PREDICTION_NOT_A_PRICE', message: 'the model gave no price for an input' });
        }
        events.emit('counterexample', {
          candidateId: leaderId,
          observationId: row.id,
          predictedCents: Math.min(1_000_000, predicted ?? 0),
          actualCents: row.actualMinor,
        });
      }
      challenges.push({ round: rounds, modelHash: leader.score.modelHash, freshProbes: challenged.fresh.length, mismatches });
      if (unstable()) return 'TARGET_NONDETERMINISTIC';
      rank([]);
      announce();
      await journal.checkpoint();
      // After a halting failure no further model call is spent on a target that will not be asked.
      const stoppedHere = haltCode();
      if (stoppedHere !== null) return stoppedHere;
      const current = leading();
      // With no mismatch anywhere there is nothing to revise, and none is forced.
      if (mismatches === 0 && (current?.score.mismatches.length ?? 0) === 0) return null;
      const optional: ReasoningRole[] = ['experiment', 'hypothesis', 'adversarial'];
      if (rounds < limits.maxRounds && budget.remaining('TRAIN') > 0 && session.canPlan(optional)) {
        stage('COLLECTING');
        const more = await probe(browser, 'experiment', 'collect observations that explain the mismatches');
        if (!more.ok) return more.code;
        rank([]);
      }
    }
    return null;
  }

  /**
   * Before freezing, code may move the strongest candidate's number thresholds so that it also fits
   * training rows it missed (docs/05). It sees training evidence only: no holdout input exists yet.
   */
  async function adjust(): Promise<void> {
    const parent = leading();
    if (!parent || parent.score.mismatches.length === 0 || candidates.size >= MAX_RECORDED_CANDIDATES) return;
    const fit = fitQuoteThresholds(parent.model, domain, [...training.values()]);
    if (!fit) return;
    const modelHash = hashQuoteModel(fit.model);
    if (candidates.has(modelHash)) return;
    rank([fit.model]);
    if (leading()?.score.modelHash !== modelHash) return;
    const record = { candidateId: randomUUID(), modelHash, model: fit.model, round: rounds };
    candidates.set(modelHash, record);
    journal.candidate({ ...record, agentStatedLimitations: [] });
    const note = adjustmentNote(fit.moves);
    notes.push(`${note} The adjusted model was not challenged afterwards.`);
    events.emit('warning', { code: 'THRESHOLD_ADJUSTED', message: note });
    announce();
    await journal.checkpoint();
  }

  events.emit('run_started', { mode: 'ui' });
  stage('DISCOVERING');
  await journal.checkpoint();
  const exploring = createBrowser('TRAIN');
  let cause: string | null;
  try {
    const stopped = await infer(exploring);
    // A refusal is remembered even when the loop ended for another reason, or for none.
    const seen = haltCode();
    cause = isTargetRefusal(seen) ? seen : (stopped ?? seen);
  } finally {
    await exploring.close();
  }

  const hasEvidence = training.size > 0;
  if (cancelled()) return finish('CANCELLED', 'CANCELLED');
  if (unstable()) return finish(hasEvidence ? 'PARTIAL' : 'FAILED', 'TARGET_NONDETERMINISTIC');
  await adjust();
  const chosen = leading();
  if (!chosen) return finish(hasEvidence ? 'PARTIAL' : 'FAILED', cause ?? 'NO_VALID_MODEL');
  frozen = {
    model: chosen.model,
    modelHash: chosen.score.modelHash,
    matches: chosen.score.exactMatches,
    total: chosen.score.total,
  };
  // A target that refused or throttled is not approached again with a new session (docs/08).
  if (isTargetRefusal(cause)) return finish('PARTIAL', cause);
  const remaining = limits.durationMs - (now() - startedAt);
  if (remaining <= 0) return finish('PARTIAL', 'DEADLINE_EXCEEDED');

  stage('VERIFYING');
  events.emit('model_frozen', { modelHash: frozen.modelHash, model: frozen.model });
  // The frozen model is durable before any holdout input exists.
  await journal.checkpoint();

  // Chosen only now, from inputs never attempted, and seen by no agent.
  const seed = dependencies.holdoutSeed();
  const plan = sampleQuoteHoldout({
    domain,
    attempted: evidence.map((entry) => entry.observation.input),
    model: chosen.model,
    rng: seededRng(seed),
  });
  const differences: NonNullable<QuoteRunReport['verification']>['differences'][number][] = [];
  let attempted = 0;
  let valid = 0;
  let passed = 0;
  const errors: number[] = [];
  const strata = new Set<string>();
  const summarize = (): VerificationSummary =>
    verificationSummarySchema.parse({
      attempted,
      valid,
      passed,
      failed: valid - passed,
      targetErrors: attempted - valid,
      accuracy: valid === 0 ? null : passed / valid,
      maeCents: valid === 0 ? null : errors.reduce((sum, value) => sum + value, 0) / valid,
      maxErrorCents: valid === 0 ? null : Math.min(1_000_000, Math.max(...errors)),
      // The amount range belongs to the first rule language: unknown here, never zero.
      coverage: { categoryCombinations: Math.min(8, strata.size), minAmountCents: null, maxAmountCents: null },
      sufficientEvidence: valid >= MIN_SUFFICIENT_COMPARISONS,
    });
  halted = null;
  journal.holdoutPlan({ seed, distribution: plan.distribution, planned: plan.inputs.length });
  await journal.checkpoint();
  const holdout = createBrowser('HOLDOUT');
  const holdoutSignal = AbortSignal.any([cancel, AbortSignal.timeout(Math.ceil(remaining))]);
  try {
    for (const input of plan.inputs) {
      if (holdoutSignal.aborted || haltCode() !== null) break;
      const observed = await submit(holdout, 'HOLDOUT', input, 'FIRST', holdoutSignal);
      if (observed === null) break;
      attempted += 1;
      if (observed.status !== 'OK' || observed.amount === null) continue;
      valid += 1;
      let predicted: number | null = null;
      try {
        predicted = predictMinor(chosen.model, domain, input);
      } catch (error) {
        if (!(error instanceof QuoteOutOfRangeError)) throw error;
      }
      strata.add(quoteStratum(domain, input));
      errors.push(Math.abs((predicted ?? 0) - observed.amount));
      if (predicted === observed.amount) passed += 1;
      else differences.push({ observationId: observed.id, input, predicted, actual: observed.amount });
      journal.verificationProgress(summarize());
      if (attempted % 5 === 0) events.emit('verification_progress', { summary: summarize() });
      await journal.checkpoint();
    }
  } finally {
    await holdout.close();
  }
  const accuracy = valid === 0 ? null : passed / valid;
  verification = {
    planned: plan.inputs.length,
    attempted,
    valid,
    passed,
    accuracy,
    lowMatch: accuracy !== null && accuracy < LOW_MATCH_BELOW,
    seed,
    distribution: plan.distribution,
    differences,
    summary: summarize(),
    stopReason: haltCode(),
  };
  events.emit('verification_progress', { summary: verification.summary });
  if (cancelled()) return finish('CANCELLED', 'CANCELLED');
  if (valid < MIN_VALID_HOLDOUT) return finish('PARTIAL', haltCode() ?? 'INSUFFICIENT_EVIDENCE');
  if (cause !== null) return finish('PARTIAL', cause);
  if (!challenges.some((entry) => entry.freshProbes > 0)) return finish('PARTIAL', 'CHALLENGE_NOT_COMPLETED');
  return finish('COMPLETE', null);
}
