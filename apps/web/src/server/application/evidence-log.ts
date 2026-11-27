// Append-only evidence of one run. Records are validated, copied and frozen on the way in, so
// nothing can be edited or removed afterwards. In memory only: persistence is a later phase.
import { randomUUID } from 'node:crypto';
import {
  isSuccessful,
  observationSchema,
  type Observation,
  type ObservationPhase,
  type SuccessfulObservation,
} from '../domain/experiment/observation';
import { inputFingerprint, type ExperimentInput } from '../domain/pricing/experiment-input';
import { deepFreeze } from '../domain/wire';

export type AttemptKind = 'FIRST' | 'RETRY' | 'REPEAT';

export interface AttemptRecord {
  readonly kind: 'ATTEMPT';
  /** The observation's ID: the stable ID other records and candidates cite. */
  readonly id: string;
  readonly observation: Observation;
  readonly fingerprint: string;
  readonly attempt: AttemptKind;
  readonly purpose: string;
}

/** A request refused before anything reached the target. It is not an attempt. */
export interface RejectionRecord {
  readonly kind: 'REJECTED';
  readonly id: string;
  readonly phase: ObservationPhase;
  readonly timestamp: string;
  readonly durationMs: 0;
  /** Fixed vocabulary only: never a submitted value or key. */
  readonly reasons: readonly string[];
}

export type EvidenceRecord = AttemptRecord | RejectionRecord;

export class EvidenceLog {
  readonly #records: EvidenceRecord[] = [];
  readonly #byId = new Map<string, EvidenceRecord>();
  readonly #now: () => number;
  readonly #newId: () => string;

  constructor(options: { now?: () => number; newId?: () => string } = {}) {
    this.#now = options.now ?? Date.now;
    this.#newId = options.newId ?? randomUUID;
  }

  #append<R extends EvidenceRecord>(record: R): R {
    if (this.#byId.has(record.id)) throw new Error('evidence ID already recorded');
    const frozen = deepFreeze(record);
    this.#records.push(frozen);
    this.#byId.set(frozen.id, frozen);
    return frozen;
  }

  recordAttempt(observation: Observation, attempt: AttemptKind, purpose: string): AttemptRecord {
    const copy = observationSchema.parse(observation);
    return this.#append({
      kind: 'ATTEMPT',
      id: copy.id,
      observation: copy,
      fingerprint: inputFingerprint(copy.input),
      attempt,
      purpose,
    });
  }

  recordRejection(phase: ObservationPhase, reasons: readonly string[]): RejectionRecord {
    return this.#append({
      kind: 'REJECTED',
      id: this.#newId(),
      phase,
      timestamp: new Date(this.#now()).toISOString(),
      durationMs: 0,
      reasons: [...reasons],
    });
  }

  records(): readonly EvidenceRecord[] {
    return Object.freeze([...this.#records]);
  }

  get(id: string): EvidenceRecord | undefined {
    return this.#byId.get(id);
  }

  observations(phase?: ObservationPhase): Observation[] {
    return this.#records.flatMap((record) =>
      record.kind === 'ATTEMPT' && (phase === undefined || record.observation.phase === phase)
        ? [record.observation]
        : [],
    );
  }

  /** Every successful observation of this input, in any phase, oldest first. */
  successesFor(input: ExperimentInput): SuccessfulObservation[] {
    const fingerprint = inputFingerprint(input);
    return this.observations()
      .filter(isSuccessful)
      .filter((observation) => inputFingerprint(observation.input) === fingerprint);
  }
}
