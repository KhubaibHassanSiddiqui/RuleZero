// The typed tools later phases give to agents. They speak only in snapshots, IDs, domain inputs
// and evidence, never in selectors, URLs or script, so a different compatible target needs a new
// catalog entry and no change here. Only implemented tools appear in this interface.
import { BrowserFailure, type FailureCode } from '../domain/experiment/failures';
import type { Observation } from '../domain/experiment/observation';
import { workflowMappingSchema, type UiSnapshot, type WorkflowMapping } from '../domain/experiment/ui';
import type { ExperimentInput } from '../domain/pricing/experiment-input';
import {
  InconsistentEvidenceError,
  rankCandidates,
  type CandidateProposal,
  type Ranking,
} from '../domain/pricing/scoring';
import { unseenInputPool } from '../domain/pricing/unseen-pool';
import type { BrowserPort } from '../ports/browser';
import type { ExperimentRun } from './experiment-run';
import { ExperimentRunner, type AttemptHook, type BatchReport } from './experiment-runner';

/** docs/06: a run keeps up to nine candidate models. */
export const MAX_PROPOSALS = 9;

export type ToolErrorCode = FailureCode | 'INSUFFICIENT_EVIDENCE';

export type ToolResult<T> = { ok: true; value: T } | { ok: false; error: { code: ToolErrorCode } };

export interface ExperimentTools {
  inspectUi(signal: AbortSignal): Promise<ToolResult<UiSnapshot>>;
  /** `mapping` is untrusted: it may only select IDs from the snapshot. */
  selectMapping(mapping: unknown): Promise<ToolResult<WorkflowMapping>>;
  /** `args` is untrusted: up to 12 inputs and a short purpose. */
  proposeBatch(
    args: { inputs: unknown; purpose: unknown },
    signal: AbortSignal,
    onAttempt?: AttemptHook,
  ): Promise<ToolResult<BatchReport>>;
  /** Submits an observed input again. The orchestrator's own check: no agent can ask for it. */
  repeatInput(
    args: { input: ExperimentInput; purpose: string },
    signal: AbortSignal,
    onAttempt?: AttemptHook,
  ): Promise<ToolResult<BatchReport>>;
  /** Scores and ranks candidates against this run's own training evidence. */
  evaluateCandidates(proposals: readonly CandidateProposal[]): ToolResult<Ranking>;
  trainingEvidence(): Observation[];
  unseenInputs(): ExperimentInput[];
}

const succeed = <T>(value: T): ToolResult<T> => ({ ok: true, value });
const refuse = <T>(code: ToolErrorCode): ToolResult<T> => ({ ok: false, error: { code } });

/** Expected failures become codes. Anything else is a defect and is not hidden. */
async function attempt<T>(work: () => Promise<T>): Promise<ToolResult<T>> {
  try {
    return succeed(await work());
  } catch (error) {
    if (error instanceof BrowserFailure) return refuse(error.code);
    throw error;
  }
}

/** Tools over one training session. The caller owns the browser and closes it. */
export function createExperimentTools(run: ExperimentRun, browser: BrowserPort): ExperimentTools {
  const runner = new ExperimentRunner({ run, browser, phase: 'TRAIN' });
  let configured = false;
  return {
    inspectUi: (signal) => attempt(() => browser.inspect(signal)),

    selectMapping(mapping) {
      const parsed = workflowMappingSchema.safeParse(mapping);
      if (!parsed.success) return Promise.resolve(refuse('INVALID_MAPPING'));
      return attempt(async () => {
        await browser.configure(parsed.data);
        configured = true;
        return parsed.data;
      });
    },

    proposeBatch(args, signal, onAttempt) {
      if (!configured) return Promise.resolve(refuse('NOT_CONFIGURED'));
      return attempt(() => runner.runBatch(args, signal, onAttempt));
    },

    repeatInput(args, signal, onAttempt) {
      if (!configured) return Promise.resolve(refuse('NOT_CONFIGURED'));
      return attempt(() => runner.repeat(args, signal, onAttempt));
    },

    evaluateCandidates(proposals) {
      if (proposals.length < 1 || proposals.length > MAX_PROPOSALS) return refuse('INVALID_INPUT');
      if (run.nondeterministic) return refuse('TARGET_NONDETERMINISTIC');
      const training = run.evidence.observations('TRAIN');
      if (!training.some((observation) => observation.status === 'OK')) return refuse('INSUFFICIENT_EVIDENCE');
      try {
        return succeed(rankCandidates(proposals, training));
      } catch (error) {
        if (error instanceof InconsistentEvidenceError) return refuse('TARGET_NONDETERMINISTIC');
        throw error;
      }
    },

    trainingEvidence: () => run.evidence.observations('TRAIN'),
    unseenInputs: () => unseenInputPool(run.evidence.observations()),
  };
}
