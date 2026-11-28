// What every browser session of one run shares: evidence, the target-attempt budget and the
// nondeterminism stop.
import type { ObservationPhase } from '../domain/experiment/observation';
import { EvidenceLog } from './evidence-log';

/** docs/04: at most 100 attempted submissions per run, 30 of them kept for holdout. */
export const MAX_TARGET_ATTEMPTS = 100;
export const HOLDOUT_RESERVE = 30;

export class AttemptBudget {
  #total = 0;
  #exploration = 0;
  #holdout = 0;
  readonly maxAttempts: number;
  readonly holdoutReserve: number;

  /** Limits may be lowered, never raised above the ceiling. */
  constructor(limits: { maxAttempts?: number; holdoutReserve?: number } = {}) {
    this.maxAttempts = limits.maxAttempts ?? MAX_TARGET_ATTEMPTS;
    this.holdoutReserve = limits.holdoutReserve ?? Math.min(HOLDOUT_RESERVE, this.maxAttempts);
    const valid = (value: number) => Number.isInteger(value) && value >= 0;
    if (
      !valid(this.maxAttempts) ||
      !valid(this.holdoutReserve) ||
      this.maxAttempts > MAX_TARGET_ATTEMPTS ||
      this.holdoutReserve > this.maxAttempts
    ) {
      throw new RangeError('invalid attempt limits');
    }
  }

  get used(): number {
    return this.#total;
  }

  remaining(phase: ObservationPhase): number {
    const overall = this.maxAttempts - this.#total;
    // Holdout may not grow into attempts that exploration left unused.
    if (phase === 'HOLDOUT') return Math.min(overall, HOLDOUT_RESERVE - this.#holdout);
    return Math.min(overall, this.maxAttempts - this.holdoutReserve - this.#exploration);
  }

  /** Counts one submission before it is made; a failed one stays counted. */
  tryConsume(phase: ObservationPhase): boolean {
    if (this.remaining(phase) <= 0) return false;
    this.#total += 1;
    if (phase === 'HOLDOUT') this.#holdout += 1;
    else this.#exploration += 1;
    return true;
  }
}

export class ExperimentRun {
  readonly evidence: EvidenceLog;
  readonly budget: AttemptBudget;
  #nondeterministic = false;

  constructor(options: { evidence?: EvidenceLog; budget?: AttemptBudget } = {}) {
    this.evidence = options.evidence ?? new EvidenceLog();
    this.budget = options.budget ?? new AttemptBudget();
  }

  /** Once the same input has had two prices, no further experiment of this run is meaningful. */
  get nondeterministic(): boolean {
    return this.#nondeterministic;
  }

  markNondeterministic(): void {
    this.#nondeterministic = true;
  }
}
