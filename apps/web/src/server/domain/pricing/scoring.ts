// Candidate scoring and ranking exactly as docs/05 defines them. Every count is computed here
// from recorded observations; nothing reported by a model is trusted.
import { isSuccessful, type Observation, type SuccessfulObservation } from '../experiment/observation';
import { hashRuleModel, modelComplexity } from './canonical';
import { predictCents } from './evaluate';
import { inputFingerprint, type ExperimentInput } from './experiment-input';
import { parseRuleModel, type RuleModelIssue, type ValidRuleModel } from './rule-model';

export const MAX_CANDIDATES = 3;
export const MAX_EVIDENCE_IDS = 70;

export interface Prediction {
  observationId: string;
  input: ExperimentInput;
  actualCents: number;
  predictedCents: number;
  /** predicted − actual, in cents. Zero means an exact match. */
  differenceCents: number;
}

export interface ModelScore {
  modelHash: string;
  exactMatches: number;
  /** Distinct training inputs with a successful observation. */
  total: number;
  totalAbsoluteResidualCents: number;
  maxAbsoluteResidualCents: number;
  complexity: number;
  mismatches: Prediction[];
}

export class InconsistentEvidenceError extends Error {
  override readonly name = 'InconsistentEvidenceError';
  constructor() {
    super('the same input was observed with different prices');
  }
}

/** The one set every candidate is scored on: successful training rows, one per distinct input. */
export function scoringSet(observations: readonly Observation[]): SuccessfulObservation[] {
  const byInput = new Map<string, SuccessfulObservation>();
  for (const observation of observations) {
    if (observation.phase !== 'TRAIN' || !isSuccessful(observation)) continue;
    const key = inputFingerprint(observation.input);
    const first = byInput.get(key);
    if (!first) byInput.set(key, observation);
    else if (first.actualCents !== observation.actualCents) throw new InconsistentEvidenceError();
  }
  return [...byInput.values()];
}

export function predict(model: ValidRuleModel, observation: SuccessfulObservation): Prediction {
  const predictedCents = predictCents(model, observation.input);
  return {
    observationId: observation.id,
    input: observation.input,
    actualCents: observation.actualCents,
    predictedCents,
    differenceCents: predictedCents - observation.actualCents,
  };
}

export function scoreRuleModel(model: ValidRuleModel, observations: readonly Observation[]): ModelScore {
  const predictions = scoringSet(observations).map((observation) => predict(model, observation));
  const residuals = predictions.map((prediction) => Math.abs(prediction.differenceCents));
  return {
    modelHash: hashRuleModel(model),
    exactMatches: residuals.filter((residual) => residual === 0).length,
    total: predictions.length,
    totalAbsoluteResidualCents: residuals.reduce((sum, residual) => sum + residual, 0),
    maxAbsoluteResidualCents: residuals.reduce((max, residual) => Math.max(max, residual), 0),
    complexity: modelComplexity(model),
    mismatches: predictions.filter((prediction) => prediction.differenceCents !== 0),
  };
}

/** Most exact matches, then lowest total residual, then lowest complexity, then canonical hash. */
export function compareScores(left: ModelScore, right: ModelScore): number {
  return (
    right.exactMatches - left.exactMatches ||
    left.totalAbsoluteResidualCents - right.totalAbsoluteResidualCents ||
    left.complexity - right.complexity ||
    (left.modelHash < right.modelHash ? -1 : left.modelHash > right.modelHash ? 1 : 0)
  );
}

export interface CandidateProposal {
  model: unknown;
  evidenceIds: readonly string[];
}

export interface RankedCandidate {
  /** Position of the proposal in the request. */
  proposalIndex: number;
  model: ValidRuleModel;
  evidenceIds: string[];
  score: ModelScore;
}

export type CandidateRejection = { proposalIndex: number } & (
  | { reason: 'INVALID_MODEL'; issues: RuleModelIssue[] }
  | { reason: 'INVALID_EVIDENCE' }
  | { reason: 'DUPLICATE' }
  | { reason: 'BELOW_CUTOFF' }
);

export interface Ranking {
  /** Best first, at most three, no two with the same canonical form. */
  ranked: RankedCandidate[];
  rejected: CandidateRejection[];
}

/**
 * `observations` must be this run's recorded evidence: a cited ID is accepted only when it names a
 * successful training observation in that list.
 */
export function rankCandidates(
  proposals: readonly CandidateProposal[],
  observations: readonly Observation[],
): Ranking {
  const citable = new Set(
    observations.filter((o) => o.phase === 'TRAIN' && isSuccessful(o)).map((observation) => observation.id),
  );
  const rejected: CandidateRejection[] = [];
  const scored: RankedCandidate[] = [];
  const seen = new Set<string>();
  proposals.forEach((proposal, proposalIndex) => {
    const parsed = parseRuleModel(proposal.model);
    if (!parsed.ok) {
      rejected.push({ proposalIndex, reason: 'INVALID_MODEL', issues: parsed.issues });
      return;
    }
    const ids = [...proposal.evidenceIds];
    if (ids.length === 0 || ids.length > MAX_EVIDENCE_IDS || !ids.every((id) => citable.has(id))) {
      rejected.push({ proposalIndex, reason: 'INVALID_EVIDENCE' });
      return;
    }
    const score = scoreRuleModel(parsed.model, observations);
    if (seen.has(score.modelHash)) {
      rejected.push({ proposalIndex, reason: 'DUPLICATE' });
      return;
    }
    seen.add(score.modelHash);
    scored.push({ proposalIndex, model: parsed.model, evidenceIds: [...new Set(ids)], score });
  });
  scored.sort((left, right) => compareScores(left.score, right.score));
  for (const dropped of scored.slice(MAX_CANDIDATES)) {
    rejected.push({ proposalIndex: dropped.proposalIndex, reason: 'BELOW_CUTOFF' });
  }
  return { ranked: scored.slice(0, MAX_CANDIDATES), rejected };
}
