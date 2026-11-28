// TEST ONLY. A BrowserPort over invented arithmetic, for orchestration limits that do not need
// Chromium. It validates mappings with the real validator.
import { randomUUID } from 'node:crypto';
import { BrowserFailure, type FailureCode } from '../../src/server/domain/experiment/failures';
import type { Observation, ObservationPhase } from '../../src/server/domain/experiment/observation';
import { validateWorkflowMapping, type UiSnapshot, type WorkflowMapping } from '../../src/server/domain/experiment/ui';
import type { ExperimentInput } from '../../src/server/domain/pricing/experiment-input';
import type { BrowserPort } from '../../src/server/ports/browser';

const control = { min: null, max: null, step: null, options: [] as string[] };

export const SNAPSHOT: UiSnapshot = {
  fields: [
    { ...control, id: 'F1', label: 'Order value', type: 'number', min: 1, max: 500, step: 1 },
    { ...control, id: 'F2', label: 'Tier', type: 'select', options: ['standard', 'gold'] },
    { ...control, id: 'F3', label: 'Destination', type: 'select', options: ['domestic', 'international'] },
    { ...control, id: 'F4', label: 'Off-peak day', type: 'checkbox' },
  ],
  actions: [{ id: 'A1', label: 'Price it' }],
  outputs: [{ id: 'O1', label: 'Price' }],
};

/** The same arithmetic as the second test form: 10% off for gold, 5.00 to ship abroad. */
export const targetCents = (input: ExperimentInput): number =>
  (input.amountCents * (input.membership === 'gold' ? 90 : 100)) / 100 +
  (input.region === 'international' ? 500 : 0);

export type Answer = number | FailureCode;

export interface TableTarget {
  create: (phase: ObservationPhase) => BrowserPort;
  /** Every submission, with its phase. */
  readonly submitted: { phase: ObservationPhase; input: ExperimentInput }[];
  readonly opened: ObservationPhase[];
  readonly closed: ObservationPhase[];
}

export function tableTarget(
  options: {
    answer?: (input: ExperimentInput, phase: ObservationPhase, call: number) => Answer;
    snapshot?: (phase: ObservationPhase) => UiSnapshot;
  } = {},
): TableTarget {
  const answer = options.answer ?? targetCents;
  const target: TableTarget = {
    submitted: [],
    opened: [],
    closed: [],
    create(phase) {
      target.opened.push(phase);
      let mapping: WorkflowMapping | undefined;
      let closed = false;
      const snapshot = options.snapshot?.(phase) ?? SNAPSHOT;
      return {
        inspect: (signal) =>
          signal.aborted
            ? Promise.reject(new BrowserFailure('CANCELLED', 'inspect'))
            : Promise.resolve(structuredClone(snapshot)),
        configure(candidate) {
          const checked = validateWorkflowMapping(snapshot, candidate);
          if (!checked.ok) return Promise.reject(new BrowserFailure('INVALID_MAPPING', 'configure'));
          mapping = checked.mapping;
          return Promise.resolve();
        },
        execute(input): Promise<Observation> {
          if (!mapping || closed) return Promise.reject(new BrowserFailure('NOT_CONFIGURED', 'execute'));
          target.submitted.push({ phase, input: { ...input } });
          const result = answer(input, phase, target.submitted.length);
          const base = {
            id: randomUUID(),
            phase,
            input: { ...input },
            durationMs: 1,
            timestamp: '2026-11-28T10:00:00.000Z',
          };
          return Promise.resolve(
            typeof result === 'number'
              ? { ...base, status: 'OK', actualCents: result, errorCode: null }
              : { ...base, status: 'ERROR', actualCents: null, errorCode: result },
          );
        },
        close() {
          if (!closed) target.closed.push(phase);
          closed = true;
          return Promise.resolve();
        },
      };
    },
  };
  return target;
}
