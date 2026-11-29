// Which model, if any, source may be generated from. The frozen model is the only one chosen for the
// user. A candidate is offered only when nothing was frozen, and only by explicit choice.
import { isQuoteModel } from '../../shared/contract/any-domain';
import type { RunExport } from '../../shared/contract/export';
import type { QuoteDomain, QuoteModel } from '../../shared/contract/quote-model';
import type { RuleModel } from '../../shared/contract/rule-model';
import type { RunSnapshot } from '../../shared/contract/snapshot';
import { listingAt } from '../../shared/target-catalog';
import { isTerminal } from '../run/status';

export interface ModelChoice {
  readonly model: RuleModel | QuoteModel;
  readonly modelHash: string;
  /** The input domain of a model in the general rule language; absent for the first language. */
  readonly domain?: QuoteDomain;
}

export interface CandidateChoice extends ModelChoice {
  readonly candidateId: string;
}

export type CodeSubject =
  | { readonly state: 'running' }
  | ({ readonly state: 'frozen' } & ModelChoice)
  /** A frozen model is recorded, but its identity is missing or the two records disagree. */
  | { readonly state: 'inconsistent' }
  | { readonly state: 'loading' }
  /** Nothing was frozen in the snapshot, and the export that would list candidates cannot be read. */
  | { readonly state: 'unavailable' }
  | { readonly state: 'no-model' }
  /** A model in the general rule language whose inputs are not known: there is nothing to type them by. */
  | { readonly state: 'unsupported-language' }
  | { readonly state: 'candidates'; readonly candidates: readonly CandidateChoice[] };

export function codeSubject(
  snapshot: RunSnapshot,
  report: RunExport | null,
  reportState: 'idle' | 'loading' | 'ready' | 'error',
): CodeSubject {
  if (!isTerminal(snapshot.status)) return { state: 'running' };
  const recorded = report?.frozen ?? null;
  const domain = listingAt(snapshot.targetUrl)?.domain;
  /** A choice that can be translated, or null for a general model of an unknown application. */
  const choiceOf = (model: RuleModel | QuoteModel, modelHash: string): ModelChoice | null =>
    !isQuoteModel(model) ? { model, modelHash } : domain ? { model, modelHash, domain } : null;
  const model = snapshot.frozenModel ?? recorded?.model ?? null;
  if (model !== null) {
    const modelHash = snapshot.modelHash ?? recorded?.modelHash ?? null;
    const disagrees = snapshot.modelHash !== null && recorded !== null && recorded.modelHash !== snapshot.modelHash;
    if (modelHash === null || disagrees) return { state: 'inconsistent' };
    const choice = choiceOf(model, modelHash);
    return choice ? { state: 'frozen', ...choice } : { state: 'unsupported-language' };
  }
  if (report === null) return { state: reportState === 'error' ? 'unavailable' : 'loading' };
  if (report.candidates.length === 0) return { state: 'no-model' };
  const candidates = report.candidates.flatMap(({ candidateId, model: candidate, modelHash }) => {
    const choice = choiceOf(candidate, modelHash);
    return choice ? [{ candidateId, ...choice }] : [];
  });
  return candidates.length === 0 ? { state: 'unsupported-language' } : { state: 'candidates', candidates };
}
