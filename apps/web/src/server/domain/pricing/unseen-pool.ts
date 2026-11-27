// Every valid input that training never tried. Verification (a later phase) samples from this.
import type { Observation } from '../experiment/observation';
import { enumerateInputDomain, inputFingerprint, type ExperimentInput } from './experiment-input';

/**
 * Excludes every input with a training observation, whether it succeeded or failed: a failed
 * submission still reached the target, so that input is no longer unseen.
 */
export function unseenInputPool(observations: readonly Observation[]): ExperimentInput[] {
  const attempted = new Set(
    observations.filter((o) => o.phase === 'TRAIN').map((observation) => inputFingerprint(observation.input)),
  );
  return enumerateInputDomain().filter((input) => !attempted.has(inputFingerprint(input)));
}
