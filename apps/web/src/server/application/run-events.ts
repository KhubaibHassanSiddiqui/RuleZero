// Bounded, validated, append-only events of one run (docs/06 limits). In memory only: nothing
// here is durable, and persistence belongs to a later phase.
import { runEventSchema, type EventPayload, type RunEvent, type RunEventType } from '../domain/run/events';
import { deepFreeze } from '../domain/wire';

export const MAX_EVENTS = 500;
export const MAX_EVENT_BYTES = 8_192;
/** Slots kept back so that how a run ended is never the thing that gets dropped. */
const RESERVED = 10;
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

export function createEventRecorder(options: { runId: string; now: () => number; limit?: number }): EventRecorder {
  const limit = Math.min(options.limit ?? MAX_EVENTS, MAX_EVENTS);
  const log: RunEvent[] = [];
  let dropped = 0;
  return {
    emit(type, payload) {
      const room = ESSENTIAL.has(type) ? limit : limit - RESERVED;
      if (log.length >= room) {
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
      if (Buffer.byteLength(JSON.stringify(event), 'utf8') > MAX_EVENT_BYTES) {
        throw new RangeError(`${type} event is too large`);
      }
      log.push(deepFreeze(event));
    },
    events: () => Object.freeze([...log]),
    get dropped() {
      return dropped;
    },
  };
}
