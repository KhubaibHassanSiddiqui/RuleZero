// Independent verification of one frozen model (docs/05). It has no model port, so no LLM can take
// part. It samples only after being given the frozen model, and it submits through a browser
// session that training never used.
import type { UiSnapshot, WorkflowMapping } from '../domain/experiment/ui';
import { BrowserFailure } from '../domain/experiment/failures';
import { predictCents } from '../domain/pricing/evaluate';
import { sampleHoldout, seededRng, type HoldoutPlan } from '../domain/pricing/holdout';
import type { ValidRuleModel } from '../domain/pricing/rule-model';
import { unseenInputPool } from '../domain/pricing/unseen-pool';
import {
  LOW_MATCH_BELOW,
  summarizeHoldout,
  type HoldoutOutcome,
  type VerificationSummary,
} from '../domain/run/verification';
import type { BrowserPort } from '../ports/browser';
import type { ExperimentRun } from './experiment-run';
import { ExperimentRunner, type AttemptHook } from './experiment-runner';

export interface FrozenModel {
  readonly model: ValidRuleModel;
  readonly modelHash: string;
}

export interface VerificationReport {
  readonly summary: VerificationSummary;
  readonly modelHash: string;
  /** Chosen after the freeze, and reported only here. */
  readonly seed: string;
  readonly distribution: HoldoutPlan['distribution'];
  readonly planned: number;
  /** Planned inputs that were never attempted. */
  readonly missing: number;
  /** Submissions made, retries included. */
  readonly submissions: number;
  readonly differences: readonly (HoldoutOutcome & { readonly differenceCents: number })[];
  readonly errorsByCode: Readonly<Record<string, number>>;
  /** Why verification ended early, or null. */
  readonly stopReason: string | null;
  readonly lowMatch: boolean;
}

export interface VerifyOptions {
  readonly run: ExperimentRun;
  /** A new session that records the HOLDOUT phase. The caller closes it. */
  readonly browser: BrowserPort;
  /** What training saw: verification needs the same form. */
  readonly snapshot: UiSnapshot;
  readonly mapping: WorkflowMapping;
  readonly frozen: FrozenModel;
  readonly seed: () => string;
  readonly signal: AbortSignal;
  /** Awaited after the sample is chosen and before the first holdout submission. */
  readonly onPlan?: (plan: {
    seed: string;
    distribution: HoldoutPlan['distribution'];
    planned: number;
  }) => Promise<void> | void;
  /** Awaited after each submission, retries included. */
  readonly onAttempt?: AttemptHook;
  /** Awaited after each holdout input, with the summary so far. */
  readonly onResult?: (summary: VerificationSummary) => Promise<void> | void;
}

export async function verifyFrozenModel(options: VerifyOptions): Promise<VerificationReport> {
  const { run, browser, frozen, signal } = options;
  const seed = options.seed();
  const plan = sampleHoldout({
    pool: unseenInputPool(run.evidence.observations()),
    model: frozen.model,
    rng: seededRng(seed),
  });
  const outcomes: HoldoutOutcome[] = [];
  const usedBefore = run.budget.used;
  let stopReason: string | null = null;

  try {
    const snapshot = await browser.inspect(signal);
    if (JSON.stringify(snapshot) !== JSON.stringify(options.snapshot)) {
      throw new BrowserFailure('TARGET_UNSUPPORTED', 'form-changed');
    }
    await browser.configure(options.mapping);
    await options.onPlan?.({ seed, distribution: plan.distribution, planned: plan.inputs.length });
    const runner = new ExperimentRunner({ run, browser, phase: 'HOLDOUT' });
    for (const input of plan.inputs) {
      const report = await runner.runBatch(
        { inputs: [input], purpose: 'independent holdout' },
        signal,
        options.onAttempt,
      );
      if (report.status === 'REJECTED') throw new Error('a sampled holdout input was rejected');
      const [result] = report.results;
      const observationId = result?.observationIds.at(-1);
      if (result && observationId !== undefined) {
        outcomes.push({
          input,
          observationId,
          predictedCents: predictCents(frozen.model, input),
          actualCents: result.actualCents,
          errorCode: result.errorCode,
        });
        await options.onResult?.(summarizeHoldout(outcomes));
      }
      if (report.status === 'STOPPED') {
        stopReason = report.stopReason;
        break;
      }
    }
  } catch (error) {
    if (!(error instanceof BrowserFailure)) throw error;
    stopReason = error.code;
  }

  const summary = summarizeHoldout(outcomes);
  const errorsByCode: Record<string, number> = {};
  for (const { errorCode } of outcomes) {
    if (errorCode !== null) errorsByCode[errorCode] = (errorsByCode[errorCode] ?? 0) + 1;
  }
  return {
    summary,
    modelHash: frozen.modelHash,
    seed,
    distribution: plan.distribution,
    planned: plan.inputs.length,
    missing: plan.inputs.length - outcomes.length,
    submissions: run.budget.used - usedBefore,
    differences: outcomes.flatMap((outcome) =>
      outcome.actualCents === null || outcome.actualCents === outcome.predictedCents
        ? []
        : [{ ...outcome, differenceCents: outcome.predictedCents - outcome.actualCents }],
    ),
    errorsByCode,
    stopReason,
    lowMatch: summary.accuracy !== null && summary.accuracy < LOW_MATCH_BELOW,
  };
}
