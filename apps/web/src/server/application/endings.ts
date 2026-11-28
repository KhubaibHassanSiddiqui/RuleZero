// The two events that end a run, and the limitations a finished run states about itself.
import { runEventSchema, type TerminalStatus } from '../domain/run/events';
import { MAX_LIMITATION_CHARS } from '../domain/run/snapshot';
import { LOW_MATCH_BELOW, MIN_SUFFICIENT_COMPARISONS, type VerificationSummary } from '../domain/run/verification';
import type { Ending } from '../ports/run-repository';

export function endingFor(
  runId: string,
  afterSeq: number,
  round: number,
  status: TerminalStatus,
  errorCode: string | null,
  nowMs: number,
): Ending {
  const timestamp = new Date(nowMs).toISOString();
  return {
    status,
    errorCode,
    events: [
      runEventSchema.parse({ runId, seq: afterSeq + 1, timestamp, type: 'stage_changed', payload: { status, round } }),
      runEventSchema.parse({ runId, seq: afterSeq + 2, timestamp, type: 'run_ended', payload: { status, errorCode } }),
    ],
  };
}

export const BASE_LIMITATIONS: readonly string[] = Object.freeze([
  'Only one synthetic pricing form with the documented input domain is tested, through its visible interface.',
  'Agreement on sampled inputs does not prove that a model equals the target.',
]);

export const INTERRUPTED_LIMITATIONS: readonly string[] = Object.freeze([
  ...BASE_LIMITATIONS,
  'The execution stopped without finishing. The stored evidence is incomplete and the run is not resumed.',
]);

export function finalLimitations(statement: string | null, verification: VerificationSummary | null): string[] {
  const notes = [...BASE_LIMITATIONS];
  if (statement !== null) notes.push(statement);
  if (verification === null) notes.push('No independent verification was completed.');
  else if (!verification.sufficientEvidence) {
    notes.push(`Fewer than ${MIN_SUFFICIENT_COMPARISONS} valid independent comparisons: the evidence is insufficient.`);
  }
  if (verification && verification.accuracy !== null && verification.accuracy < LOW_MATCH_BELOW) {
    notes.push(`Low match: fewer than ${LOW_MATCH_BELOW * 100}% of valid independent comparisons agreed exactly.`);
  }
  return notes.map((note) => Array.from(note).slice(0, MAX_LIMITATION_CHARS).join(''));
}
