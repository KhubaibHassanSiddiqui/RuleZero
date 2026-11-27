// TEST ONLY. A BrowserPort whose answers are scripted, for testing experiment execution.
import { randomUUID } from 'node:crypto';
import { BrowserFailure, type FailureCode } from '../../src/server/domain/experiment/failures';
import type { Observation, ObservationPhase } from '../../src/server/domain/experiment/observation';
import type { UiSnapshot, WorkflowMapping } from '../../src/server/domain/experiment/ui';
import type { ExperimentInput } from '../../src/server/domain/pricing/experiment-input';
import type { BrowserPort } from '../../src/server/ports/browser';

export type Answer = number | FailureCode;

export class ScriptedBrowser implements BrowserPort {
  readonly calls: ExperimentInput[] = [];
  closed = 0;
  readonly mappings: WorkflowMapping[] = [];
  /** Highest number of submissions in flight at once. */
  maxConcurrent = 0;
  #inFlight = 0;

  constructor(
    private readonly answer: (input: ExperimentInput, call: number) => Answer = (input) => input.amountCents,
    private readonly phase: ObservationPhase = 'TRAIN',
  ) {}

  inspect(): Promise<UiSnapshot> {
    return Promise.reject(new BrowserFailure('TARGET_UNSUPPORTED', 'scripted'));
  }

  configure(mapping: WorkflowMapping): Promise<void> {
    this.mappings.push(mapping);
    return Promise.resolve();
  }

  async execute(input: ExperimentInput): Promise<Observation> {
    this.#inFlight += 1;
    this.maxConcurrent = Math.max(this.maxConcurrent, this.#inFlight);
    await new Promise((resolve) => setImmediate(resolve));
    this.#inFlight -= 1;
    const result = this.answer(input, this.calls.push(input));
    const base = {
      id: randomUUID(),
      phase: this.phase,
      input: { ...input },
      durationMs: 3,
      timestamp: '2026-11-27T10:00:00.000Z',
    };
    return typeof result === 'number'
      ? { ...base, status: 'OK', actualCents: result, errorCode: null }
      : { ...base, status: 'ERROR', actualCents: null, errorCode: result };
  }

  close(): Promise<void> {
    this.closed += 1;
    return Promise.resolve();
  }
}
