// One manual comparison (docs/05): a fresh browser session, the visible form, the frozen model and
// no language model. It spends one unit of the run's quota and one of the contest's submissions,
// and changes neither the model, the training evidence nor the holdout result.
import { abortCode, BrowserFailure, isFailureCode, type FailureCode } from '../domain/experiment/failures';
import { uiSnapshotSchema, type UiSnapshot } from '../domain/experiment/ui';
import type { ManualComparison } from '../domain/run/export';
import { predictCents } from '../domain/pricing/evaluate';
import type { ExperimentInput } from '../domain/pricing/experiment-input';
import { parseQuoteModel, type QuoteDomain, type QuoteInput } from '../../shared/contract/quote-model';
import { predictMinor, QuoteOutOfRangeError } from '../domain/quote/quote';
import { toWire, type QuoteBrowser } from './quote-run';
import type { BrowserPort } from '../ports/browser';
import type { CompareBegin, CompareLimits, RunRepository, StoredRun } from '../ports/run-repository';

/** Key order is not part of a form: storage returns the stored snapshot in schema order. */
const canonical = (snapshot: UiSnapshot): string => JSON.stringify(uiSnapshotSchema.parse(snapshot));

export type CompareResult =
  | {
      readonly outcome: 'COMPARED';
      readonly observationId: string;
      readonly actualCents: number;
      readonly predictedCents: number;
      /** Predicted minus actual. */
      readonly differenceCents: number;
      readonly match: boolean;
    }
  | { readonly outcome: 'TARGET_FAILED'; readonly code: FailureCode }
  | { readonly outcome: 'REFUSED'; readonly refusal: Exclude<CompareBegin['outcome'], 'OK'> };

export async function compareRun(options: {
  repository: RunRepository;
  run: StoredRun;
  ownerHash: string;
  input: ExperimentInput;
  createBrowser: () => BrowserPort;
  limits: CompareLimits;
  signal: AbortSignal;
  now: () => number;
}): Promise<CompareResult> {
  const { repository, run, input, signal, now } = options;
  const begun = await repository.compareBegin(run.runId, options.ownerHash, options.limits);
  if (begun.outcome !== 'OK') return { outcome: 'REFUSED', refusal: begun.outcome };

  let row: ManualComparison | null = null;
  let failure: FailureCode | null = null;
  try {
    const { frozenModel, uiSnapshot, mapping } = run;
    if (frozenModel?.schemaVersion !== 1 || !uiSnapshot || !mapping) {
      throw new BrowserFailure('NOT_CONFIGURED', 'stored-form');
    }
    const predictedCents = predictCents(frozenModel, input);
    const browser = options.createBrowser();
    try {
      const snapshot = await browser.inspect(signal);
      if (canonical(snapshot) !== canonical(uiSnapshot)) {
        throw new BrowserFailure('TARGET_UNSUPPORTED', 'form-changed');
      }
      await browser.configure(mapping);
      // One comparison is one submission: no retry.
      const observation = await browser.execute(input, signal);
      const differenceCents = observation.status === 'OK' ? predictedCents - observation.actualCents : null;
      row = {
        observation,
        predictedCents,
        differenceCents,
        match: differenceCents === null ? null : differenceCents === 0,
      };
    } finally {
      await browser.close();
    }
  } catch (error) {
    if (!(error instanceof BrowserFailure)) {
      await repository.compareEnd(run.runId, begun.identity, null, new Date(now()).toISOString());
      throw error;
    }
    failure = signal.aborted ? abortCode(signal) : error.code;
  }

  return recordComparison(repository, run.runId, begun.identity, row, failure, now);
}

async function recordComparison(
  repository: RunRepository,
  runId: string,
  identity: string,
  row: ManualComparison | null,
  failure: FailureCode | null,
  now: () => number,
): Promise<CompareResult> {
  // Frees the browser lock. A result that could not be recorded is not reported.
  const ended = await repository.compareEnd(runId, identity, row, new Date(now()).toISOString());
  if (ended !== 'OK') return { outcome: 'REFUSED', refusal: 'STORAGE_UNAVAILABLE' };
  if (!row) return { outcome: 'TARGET_FAILED', code: failure ?? 'TARGET_UNSUPPORTED' };
  const { observation, predictedCents, differenceCents } = row;
  if (observation.status !== 'OK' || differenceCents === null) {
    return { outcome: 'TARGET_FAILED', code: failureOf(observation.errorCode) };
  }
  return {
    outcome: 'COMPARED',
    observationId: observation.id,
    actualCents: observation.actualCents,
    predictedCents,
    differenceCents,
    match: differenceCents === 0,
  };
}

/**
 * One manual comparison for a registered application: a fresh session, the visible form, the frozen
 * model and no language model. It spends the same quota and the same one charged submission.
 */
export async function compareQuoteRun(options: {
  repository: RunRepository;
  run: StoredRun;
  ownerHash: string;
  domain: QuoteDomain;
  input: QuoteInput;
  createBrowser: () => QuoteBrowser;
  limits: CompareLimits;
  signal: AbortSignal;
  now: () => number;
}): Promise<CompareResult> {
  const { repository, run, input, domain, signal, now } = options;
  const begun = await repository.compareBegin(run.runId, options.ownerHash, options.limits);
  if (begun.outcome !== 'OK') return { outcome: 'REFUSED', refusal: begun.outcome };

  let row: ManualComparison | null = null;
  let failure: FailureCode | null = null;
  try {
    const frozen = run.frozenModel;
    const model = frozen?.schemaVersion === 2 ? parseQuoteModel(frozen, domain) : null;
    if (!model?.ok) throw new BrowserFailure('NOT_CONFIGURED', 'stored-model');
    let predictedCents = 0;
    try {
      predictedCents = Math.min(1_000_000, predictMinor(model.model, domain, input));
    } catch (error) {
      if (!(error instanceof QuoteOutOfRangeError)) throw error;
      throw new BrowserFailure('NOT_CONFIGURED', 'no-price');
    }
    const browser = options.createBrowser();
    try {
      const observation = toWire(await browser.execute(input, signal));
      const differenceCents = observation.status === 'OK' ? predictedCents - observation.actualCents : null;
      row = { observation, predictedCents, differenceCents, match: differenceCents === null ? null : differenceCents === 0 };
    } finally {
      await browser.close();
    }
  } catch (error) {
    if (!(error instanceof BrowserFailure)) {
      await repository.compareEnd(run.runId, begun.identity, null, new Date(now()).toISOString());
      throw error;
    }
    failure = signal.aborted ? abortCode(signal) : error.code;
  }
  return recordComparison(repository, run.runId, begun.identity, row, failure, now);
}

const failureOf = (code: string | null): FailureCode =>
  code !== null && isFailureCode(code) ? code : 'TARGET_UNSUPPORTED';
