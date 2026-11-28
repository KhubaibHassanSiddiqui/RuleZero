// Bounded, validated, append-only events of one run (docs/06 limits). The recorder itself is in
// memory; run-journal.ts makes what it holds durable.
import { runEventSchema, type EventPayload, type RunEvent, type RunEventType } from '../domain/run/events';
import { deepFreeze } from '../domain/wire';
import { MAX_RUN_EVENT_BYTES } from '../ports/run-repository';

export const MAX_EVENTS = 500;
export const MAX_EVENT_BYTES = 8_192;
/** Slots kept back so that how a run ended is never the thing that gets dropped. */
const RESERVED_EVENTS = 10;
/** Bytes kept back for the same reason. */
const RESERVED_BYTES = RESERVED_EVENTS * MAX_EVENT_BYTES;
const ESSENTIAL: ReadonlySet<RunEventType> = new Set([
  'model_frozen',
  'verification_progress',
  'usage_updated',
  'run_ended',
]);

export interface EventRecorder {
  emit<T extends RunEventType>(type: T, payload: EventPayload<T>): void;
  events(): readonly RunEvent[];
  /** Events left out because the log was full. */
  readonly dropped: number;
}

export function createEventRecorder(options: {
  runId: string;
  now: () => number;
  limit?: number;
  /** Total serialized size of the log. */
  byteLimit?: number;
}): EventRecorder {
  const limit = Math.min(options.limit ?? MAX_EVENTS, MAX_EVENTS);
  const byteLimit = Math.min(options.byteLimit ?? MAX_RUN_EVENT_BYTES, MAX_RUN_EVENT_BYTES);
  const log: RunEvent[] = [];
  let bytes = 0;
  let dropped = 0;
  return {
    emit(type, payload) {
      const essential = ESSENTIAL.has(type);
      const room = essential ? limit : limit - RESERVED_EVENTS;
      if (log.length >= room || (!essential && bytes >= byteLimit - RESERVED_BYTES)) {
        dropped += 1;
        return;
      }
      // An event that breaks the contract is a defect, so this throws.
      const event = runEventSchema.parse({
        runId: options.runId,
        seq: log.length + 1,
        timestamp: new Date(options.now()).toISOString(),
        type,
        payload,
      });
      const size = Buffer.byteLength(JSON.stringify(event), 'utf8');
      if (size > MAX_EVENT_BYTES) throw new RangeError(`${type} event is too large`);
      bytes += size;
      log.push(deepFreeze(event));
    },
    events: () => Object.freeze([...log]),
    get dropped() {
      return dropped;
    },
  };
}
