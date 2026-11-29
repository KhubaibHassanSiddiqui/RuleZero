// Which model, if any, source may be generated from. The frozen model is the only one chosen for the
// user. A candidate is offered only when nothing was frozen, and only by explicit choice.
import { isQuoteModel } from '../../shared/contract/any-domain';
import type { RunExport } from '../../shared/contract/export';
import type { RuleModel } from '../../shared/contract/rule-model';
import type { RunSnapshot } from '../../shared/contract/snapshot';
import { isTerminal } from '../run/status';

export interface ModelChoice {
  readonly model: RuleModel;
  readonly modelHash: string;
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
  /** The model is in the general rule language, which has no source generator. */
  | { readonly state: 'unsupported-language' }
  | { readonly state: 'candidates'; readonly candidates: readonly CandidateChoice[] };

export function codeSubject(
  snapshot: RunSnapshot,
  report: RunExport | null,
  reportState: 'idle' | 'loading' | 'ready' | 'error',
): CodeSubject {
  if (!isTerminal(snapshot.status)) return { state: 'running' };
  const recorded = report?.frozen ?? null;
  const model = snapshot.frozenModel ?? recorded?.model ?? null;
  if (model !== null) {
    const modelHash = snapshot.modelHash ?? recorded?.modelHash ?? null;
    const disagrees = snapshot.modelHash !== null && recorded !== null && recorded.modelHash !== snapshot.modelHash;
    if (isQuoteModel(model)) return { state: 'unsupported-language' };
    return modelHash === null || disagrees ? { state: 'inconsistent' } : { state: 'frozen', model, modelHash };
  }
  if (report === null) return { state: reportState === 'error' ? 'unavailable' : 'loading' };
  if (report.candidates.length === 0) return { state: 'no-model' };
  const candidates = report.candidates.flatMap(({ candidateId, model: candidate, modelHash }) =>
    isQuoteModel(candidate) ? [] : [{ candidateId, model: candidate, modelHash }],
  );
  return candidates.length === 0 ? { state: 'unsupported-language' } : { state: 'candidates', candidates };
}
