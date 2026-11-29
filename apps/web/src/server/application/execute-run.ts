// One admitted run inside one held invocation: the orchestrator with durable writes at every
// boundary, a watcher for cancellation from another request, and exactly one finalization. Nothing
// continues after this function returns. A platform kill skips all of it: the lease then expires
// and reconciliation ends the run with its budget still charged.
import { BrowserFailure, type FailureCode } from '../domain/experiment/failures';
import type { ObservationPhase } from '../domain/experiment/observation';
import { runReportSchema, type StoredReport } from '../domain/run/export';
import type { TerminalStatus } from '../domain/run/events';
import { NO_USAGE, type RunUsage } from '../domain/run/snapshot';
import type { BrowserPort } from '../ports/browser';
import type { RunLease } from '../ports/budget';
import type { ChargeOutcome, FinalizeOutcome, RunRepository, TargetLimits } from '../ports/run-repository';
import type { AgentModel } from './budgeted-model';
import { finalLimitations, registeredLimitations } from './endings';
import { runInference, type RunLimits, type RunReport } from './orchestrator';
import { createEventRecorder, type EventRecorder } from './run-events';
import { runQuoteInference, type QuoteBrowser, type QuoteRunReport } from './quote-run';
import type { QuoteDomain } from '../../shared/contract/quote-model';
import { createRunJournal, DurabilityError, type RunJournal } from './run-journal';

/** docs/06: how often a cancel is looked for while nothing else touches storage. */
export const WATCH_INTERVAL_MS = 2_000;
const MAX_FAILED_WATCHES = 2;

export interface ExecuteRunOptions {
  readonly repository: RunRepository;
  readonly lease: RunLease;
  readonly ownerHash: string;
  /** The budgeted model of this admitted run. */
  readonly model: AgentModel;
  readonly createBrowser: (phase: ObservationPhase) => BrowserPort;
  /** Present for a registered application, which runs in the general rule language. */
  readonly quote?: QuoteExecution;
  readonly targetLimits: TargetLimits;
  readonly limits: Partial<RunLimits>;
  readonly holdoutSeed: () => string;
  /** The challenge token and server secrets: never stored. */
  readonly secrets: readonly string[];
  readonly now?: () => number;
  readonly watchIntervalMs?: number;
}

export interface QuoteExecution {
  readonly domain: QuoteDomain;
  readonly labels: Readonly<Record<string, string>>;
  /** What every result of this application states about itself. */
  readonly disclosures: readonly string[];
  readonly createBrowser: (phase: ObservationPhase) => QuoteBrowser;
}

export interface ExecuteResult {
  readonly finalize: FinalizeOutcome;
  /** A fixed code for the operational log, or null. */
  readonly defect: string | null;
  readonly calls: number;
}

const refusals: Partial<Record<ChargeOutcome, FailureCode>> = {
  CANCELLED: 'CANCELLED',
  DEADLINE: 'DEADLINE_EXCEEDED',
  PAUSED: 'BUDGET_EXCEEDED',
  RUN_CAP: 'BUDGET_EXCEEDED',
  TARGET_CAP: 'BUDGET_EXCEEDED',
};

/** Every submission is preceded by durable state and its own atomic charge. */
function durableSubmission<I, O>(
  execute: (input: I, signal: AbortSignal) => Promise<O>,
  journal: RunJournal,
  options: ExecuteRunOptions,
  cancel: () => void,
): (input: I, signal: AbortSignal) => Promise<O> {
  return async (input, signal) => {
    await journal.checkpoint();
    // An aborted session attempts nothing, so nothing is charged for it.
    if (signal.aborted) return execute(input, signal);
    const outcome = await options.repository.chargeTarget(options.lease, options.targetLimits);
    if (outcome === 'OK') {
      journal.touched();
      return execute(input, signal);
    }
    const code = refusals[outcome];
    if (code === undefined) throw journal.fail(outcome);
    if (code === 'CANCELLED') cancel();
    throw new BrowserFailure(code, 'target-budget');
  };
}

const durableBrowser = (
  inner: BrowserPort,
  journal: RunJournal,
  options: ExecuteRunOptions,
  cancel: () => void,
): BrowserPort => ({
  inspect: (signal) => inner.inspect(signal),
  configure: (mapping) => inner.configure(mapping),
  close: () => inner.close(),
  execute: durableSubmission((input, signal) => inner.execute(input, signal), journal, options, cancel),
});

const durableQuoteBrowser = (
  inner: QuoteBrowser,
  journal: RunJournal,
  options: ExecuteRunOptions,
  cancel: () => void,
): QuoteBrowser => ({
  inspect: (signal) => inner.inspect(signal),
  close: () => inner.close(),
  execute: durableSubmission((input, signal) => inner.execute(input, signal), journal, options, cancel),
});

const callOf = (dispatch: RunReport['dispatches'][number]) => ({
  correlationId: dispatch.correlationId,
  role: dispatch.role,
  modelAlias: dispatch.alias,
  durationMs: Math.min(180_000, dispatch.durationMs),
  inputTokens: dispatch.usage.promptTokens,
  outputTokens: dispatch.usage.completionTokens,
  totalTokens: dispatch.usage.totalTokens,
  outcome: dispatch.outcome,
  rejection: dispatch.rejection?.slice(0, 80) ?? null,
  repair: dispatch.repair,
});

function reportOf(report: RunReport | null): StoredReport {
  const frozen = report?.frozen ?? null;
  const verification = report?.verification ?? null;
  return runReportSchema.parse({
    rankings: report?.rankings ?? [],
    challenges: report?.challenges ?? [],
    revisions: report?.revisions ?? [],
    frozen: frozen && {
      modelHash: frozen.modelHash,
      model: frozen.model,
      candidateId: frozen.candidateId,
      trainingFit: frozen.trainingFit,
      challenged: frozen.challenged,
      statement: frozen.statement,
    },
    verification: verification && {
      summary: verification.summary,
      seed: verification.seed,
      distribution: verification.distribution,
      planned: verification.planned,
      missing: verification.missing,
      submissions: verification.submissions,
      differences: verification.differences.map(
        ({ observationId, input, predictedCents, actualCents, differenceCents }) => ({
          observationId,
          input,
          predictedCents,
          actualCents,
          differenceCents,
        }),
      ),
      errorsByCode: verification.errorsByCode,
      stopReason: verification.stopReason,
      lowMatch: verification.lowMatch,
    },
    calls: (report?.dispatches ?? []).map(callOf),
  });
}

/** The challenges that put new inputs to the frozen model itself, not to another candidate. */
const challengesOfFrozen = (report: QuoteRunReport | null) =>
  (report?.challenges ?? []).filter(
    (entry) => entry.modelHash === report?.frozen?.modelHash && entry.freshProbes > 0,
  );

/** What may be said about the frozen model; a correction by code is always named. */
function quoteStatement(report: QuoteRunReport | null): string {
  const frozen = report?.frozen;
  if (!report || !frozen) return 'No model was frozen.';
  const fitted = `It matches ${frozen.matches} of ${frozen.total} training observations.`;
  const [note] = report.notes;
  if (note !== undefined) return Array.from(`${note} ${fitted}`).slice(0, 300).join('');
  if (frozen.matches < frozen.total) return `Best available model. ${fitted}`;
  const own = challengesOfFrozen(report);
  if (own.length === 0) return 'This model was not challenged with new inputs of its own.';
  if (own.some((entry) => entry.mismatches > 0)) return 'A challenge of this model found a mismatch.';
  return 'No unexplained training observation remains. That is not proof that the model is correct.';
}

/** The stored report of a general-language run, in the same shape as the first language's. */
function quoteReportOf(report: QuoteRunReport | null): StoredReport {
  const frozen = report?.frozen ?? null;
  const verification = report?.verification ?? null;
  const idOf = (hash: string) => report?.candidates.find((entry) => entry.modelHash === hash)?.candidateId ?? null;
  const price = (value: number | null) => Math.min(1_000_000, value ?? 0);
  return runReportSchema.parse({
    rankings: [],
    challenges: (report?.challenges ?? []).flatMap(({ round, modelHash, freshProbes, mismatches }) => {
      const candidateId = idOf(modelHash);
      const outcome = mismatches > 0 ? 'COUNTEREXAMPLE' : freshProbes > 0 ? 'NO_COUNTEREXAMPLE' : 'INCONCLUSIVE';
      return candidateId === null ? [] : [{ round, candidateId, freshProbes, mismatches, outcome }];
    }),
    revisions: [],
    frozen: frozen && {
      modelHash: frozen.modelHash,
      model: frozen.model,
      candidateId: idOf(frozen.modelHash),
      trainingFit: { matches: frozen.matches, total: frozen.total },
      challenged: challengesOfFrozen(report).length > 0,
      statement: quoteStatement(report),
    },
    verification: verification && {
      summary: verification.summary,
      seed: verification.seed,
      distribution: verification.distribution,
      planned: verification.planned,
      missing: verification.planned - verification.attempted,
      submissions: verification.attempted,
      differences: verification.differences.map(({ observationId, input, predicted, actual }) => ({
        observationId,
        input,
        predictedCents: price(predicted),
        actualCents: actual,
        differenceCents: price(predicted) - actual,
      })),
      errorsByCode: {},
      stopReason: verification.stopReason,
      lowMatch: verification.lowMatch,
    },
    calls: (report?.dispatches ?? []).map(callOf),
  });
}

function storableQuoteReport(report: QuoteRunReport | null): { stored: StoredReport; defect: string | null } {
  try {
    return { stored: quoteReportOf(report), defect: null };
  } catch {
    return { stored: quoteReportOf(null), defect: 'INVALID_REPORT' };
  }
}

/** After a run that could not report, token totals are unknown rather than partly summed. */
const unknownUsage = (usage: RunUsage): RunUsage =>
  usage.calls === 0 ? NO_USAGE : { ...usage, inputTokens: null, outputTokens: null, totalTokens: null };

/** A report that fails its own contract must not keep the run from being finalized. */
function storableReport(report: RunReport | null): { stored: StoredReport; defect: string | null } {
  try {
    return { stored: reportOf(report), defect: null };
  } catch {
    return { stored: reportOf(null), defect: 'INVALID_REPORT' };
  }
}

export async function executeRun(options: ExecuteRunOptions): Promise<ExecuteResult> {
  const { repository, lease } = options;
  const now = options.now ?? Date.now;
  const interval = options.watchIntervalMs ?? WATCH_INTERVAL_MS;
  const controller = new AbortController();
  // Aborts the model request and the browser in progress. An interrupted paid call stays charged.
  const cancel = () => {
    controller.abort();
  };
  const events = createEventRecorder({ runId: lease.runId, now });
  const journal = createRunJournal({
    repository,
    lease,
    events,
    secrets: options.secrets,
    onCancel: cancel,
    onFailure: cancel,
    now,
  });

  let watching = true;
  let failedWatches = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<void> = Promise.resolve();
  const watch = async () => {
    if (now() - journal.lastContact < interval) return;
    const state = await repository.control(lease);
    // The run may have ended while this read was in flight.
    if (!watching) return;
    if (state === 'STORAGE_UNAVAILABLE') {
      failedWatches += 1;
      if (failedWatches >= MAX_FAILED_WATCHES) journal.fail(state);
      return;
    }
    failedWatches = 0;
    journal.touched();
    if (state.cancelRequested) cancel();
    if (!state.leaseHeld) journal.fail('LEASE_LOST');
  };
  const schedule = () => {
    timer = setTimeout(() => {
      pending = watch().finally(() => {
        if (watching) schedule();
      });
    }, interval);
  };

  const model: AgentModel = {
    async complete(role, messages, signal) {
      // No paid dispatch may follow state that could not be recorded.
      await journal.checkpoint();
      const call = await options.model.complete(role, messages, signal);
      if (call.status === 'REFUSED') {
        if (call.refusal === 'CANCELLED') cancel();
      } else {
        // Accounting that could not be recorded is a failed durable write like any other: the reply
        // is not acted on. An overage was recorded, and the ledger itself stops further calls.
        if (call.settlement !== 'OK' && call.settlement !== 'OVERAGE') throw journal.fail(call.settlement);
        if (call.result.cost) journal.privateCost(call.result.correlationId, call.result.cost.microUsd);
      }
      return call;
    },
  };

  let report: RunReport | null = null;
  let quoted: { report: QuoteRunReport; events: EventRecorder } | null = null;
  const quote = options.quote;
  let defect: string | null = null;
  schedule();
  try {
    if (quote) {
      const result = await runQuoteInference({
        domain: quote.domain,
        labels: quote.labels,
        model,
        createBrowser: (phase) => durableQuoteBrowser(quote.createBrowser(phase), journal, options, cancel),
        signal: controller.signal,
        events,
        journal,
        holdoutSeed: options.holdoutSeed,
        limits: options.limits,
        now,
      });
      quoted = { report: result, events };
    } else report = await runInference({
      runId: lease.runId,
      model,
      createBrowser: (phase) => durableBrowser(options.createBrowser(phase), journal, options, cancel),
      signal: controller.signal,
      events,
      journal,
      holdoutSeed: options.holdoutSeed,
      limits: options.limits,
      now,
    });
    await journal.checkpoint();
  } catch (error) {
    // The class name only: a message could contain an address.
    defect = error instanceof DurabilityError ? error.code : error instanceof Error ? error.name : 'unknown';
  } finally {
    watching = false;
    clearTimeout(timer);
    await pending;
  }

  const unrecorded = journal.failure !== null;
  if (unrecorded) defect = journal.failure?.code ?? defect;
  const ended = quoted?.report ?? report;
  const sound = ended !== null && !unrecorded && defect === null;
  // A report that was never made durable is not presented as one.
  const built = quoted
    ? storableQuoteReport(sound ? quoted.report : null)
    : storableReport(sound ? report : null);
  defect = built.defect ?? defect;
  const clean = sound && built.defect === null;
  const fallback: TerminalStatus = journal.validTraining > 0 ? 'PARTIAL' : 'FAILED';
  const status: TerminalStatus = clean ? ended.status : fallback;
  const errorCode = clean ? ended.errorCode : unrecorded ? 'STORAGE_UNAVAILABLE' : 'INTERNAL';
  const { stored } = built;
  const verification = stored.verification?.summary ?? null;
  const calls = ended?.dispatches.length ?? journal.usage.calls;
  const usage = quoted ? journal.usage : report?.usage;
  const finalize = await journal.finalize({
    ownerHash: options.ownerHash,
    status,
    errorCode,
    usage: clean && usage ? { ...usage } : unknownUsage(journal.usage),
    verification,
    limitations: finalLimitations(
      stored.frozen?.statement ?? null,
      verification,
      quote ? registeredLimitations(quote.disclosures) : undefined,
    ),
    report: JSON.stringify(stored),
  });
  return { finalize, defect, calls };
}
