// Runs controlled experiments through one browser session: validate everything first, submit
// sequentially, count every attempt, retry a transient failure once, and record what happened.
import { z } from 'zod';
import {
  abortCode,
  isFailureCode,
  isHaltingFailure,
  isTransientFailure,
  type FailureCode,
} from '../domain/experiment/failures';
import type { Observation, ObservationPhase } from '../domain/experiment/observation';
import { experimentInputSchema, inputFingerprint, type ExperimentInput } from '../domain/pricing/experiment-input';
import { boundedText } from '../domain/wire';
import type { BrowserPort } from '../ports/browser';
import type { AttemptKind, AttemptRecord } from './evidence-log';
import type { ExperimentRun } from './experiment-run';

export const MAX_BATCH_INPUTS = 12;
export const MAX_PURPOSE_CHARS = 160;

export type InputOutcome =
  /** A price was observed by a submission made now. */
  | 'OBSERVED'
  /** A submission was made and failed. */
  | 'FAILED'
  /** Answered from an earlier successful training observation; nothing was submitted. */
  | 'CACHED'
  | 'NOT_ATTEMPTED';

export interface InputResult {
  input: ExperimentInput;
  outcome: InputOutcome;
  actualCents: number | null;
  errorCode: string | null;
  /** Evidence IDs, one per attempt (or the cached observation). */
  observationIds: string[];
}

export type BatchReport =
  /** The request itself was invalid: nothing was submitted. */
  | { status: 'REJECTED'; rejectionId: string; reasons: readonly string[] }
  | {
      status: 'COMPLETED' | 'STOPPED';
      /** Why the batch ended early; null when it completed. */
      stopReason: FailureCode | null;
      results: InputResult[];
      attemptsUsed: number;
      attemptsRemaining: number;
    };

/** Awaited after each recorded attempt, before anything else is submitted. */
export type AttemptHook = (record: AttemptRecord) => Promise<void> | void;

const KNOWN_FIELDS: ReadonlySet<string> = new Set(['amountCents', 'membership', 'region', 'weekend']);

const purposeSchema = boundedText(1, MAX_PURPOSE_CHARS);

type Parsed = { ok: true; inputs: ExperimentInput[]; purpose: string } | { ok: false; reasons: string[] };

/** Reasons name a position and a known field only, so no submitted value can leak into evidence. */
function parseRequest(inputs: unknown, purpose: unknown): Parsed {
  const reasons: string[] = [];
  const text = purposeSchema.safeParse(purpose);
  if (!text.success) reasons.push('purpose');
  const list = z.array(z.unknown()).min(1).max(MAX_BATCH_INPUTS).safeParse(inputs);
  if (!list.success) return { ok: false, reasons: [...reasons, 'inputs.count'] };
  const valid: ExperimentInput[] = [];
  list.data.forEach((candidate, index) => {
    const parsed = experimentInputSchema.safeParse(candidate);
    if (parsed.success) {
      valid.push(Object.freeze(parsed.data));
      return;
    }
    for (const issue of parsed.error.issues) {
      const head = String(issue.path[0] ?? '');
      const field = KNOWN_FIELDS.has(head) ? head : issue.code === 'unrecognized_keys' ? 'unknown_key' : 'shape';
      reasons.push(`inputs.${index}.${field}`);
    }
  });
  return reasons.length > 0 || !text.success
    ? { ok: false, reasons: [...new Set(reasons)] }
    : { ok: true, inputs: valid, purpose: text.data };
}

const codeOf = (observation: Observation): FailureCode | null => {
  if (observation.status === 'OK') return null;
  return isFailureCode(observation.errorCode) ? observation.errorCode : 'TARGET_UNSUPPORTED';
};

export class ExperimentRunner {
  readonly #run: ExperimentRun;
  readonly #browser: BrowserPort;
  readonly #phase: ObservationPhase;
  #halt: FailureCode | null = null;
  #busy = false;

  /** `phase` must match the phase the browser session records. */
  constructor(options: { run: ExperimentRun; browser: BrowserPort; phase: ObservationPhase }) {
    this.#run = options.run;
    this.#browser = options.browser;
    this.#phase = options.phase;
  }

  /** Why this session may make no further submission, or null. */
  get haltReason(): FailureCode | null {
    return this.#run.nondeterministic ? 'TARGET_NONDETERMINISTIC' : this.#halt;
  }

  /** Training inputs already observed successfully are answered from evidence. */
  runBatch(
    request: { inputs: unknown; purpose: unknown },
    signal: AbortSignal,
    onAttempt?: AttemptHook,
  ): Promise<BatchReport> {
    return this.#process(request.inputs, request.purpose, signal, false, onAttempt);
  }

  /** Submits a known input again, as a separately recorded check for nondeterminism. */
  repeat(
    request: { input: unknown; purpose: unknown },
    signal: AbortSignal,
    onAttempt?: AttemptHook,
  ): Promise<BatchReport> {
    return this.#process([request.input], request.purpose, signal, true, onAttempt);
  }

  async #process(
    inputs: unknown,
    purpose: unknown,
    signal: AbortSignal,
    repeating: boolean,
    onAttempt?: AttemptHook,
  ): Promise<BatchReport> {
    // Submissions are strictly sequential: one form, one browser.
    if (this.#busy) throw new Error('a batch is already running on this session');
    this.#busy = true;
    try {
      const parsed = parseRequest(inputs, purpose);
      if (!parsed.ok) {
        const record = this.#run.evidence.recordRejection(this.#phase, parsed.reasons);
        return { status: 'REJECTED', rejectionId: record.id, reasons: record.reasons };
      }
      const results: InputResult[] = [];
      const answered = new Map<string, InputResult>();
      const before = this.#run.budget.used;
      let stopReason: FailureCode | null = null;
      for (const input of parsed.inputs) {
        const key = inputFingerprint(input);
        const duplicate = answered.get(key);
        if (duplicate && !repeating) {
          results.push({ ...duplicate, outcome: duplicate.actualCents === null ? duplicate.outcome : 'CACHED' });
          continue;
        }
        stopReason ??= this.haltReason ?? (signal.aborted ? abortCode(signal) : null);
        const cached = !repeating && this.#phase === 'TRAIN' ? this.#cached(input) : null;
        // Known answers stay available even after the session stopped submitting.
        const result: InputResult =
          cached ??
          (stopReason === null
            ? await this.#submit(input, parsed.purpose, repeating, signal, onAttempt)
            : { input, outcome: 'NOT_ATTEMPTED', actualCents: null, errorCode: stopReason, observationIds: [] });
        // With no earlier reason, only an exhausted budget leaves an input unattempted.
        if (result.outcome === 'NOT_ATTEMPTED') stopReason ??= 'BUDGET_EXCEEDED';
        stopReason ??= this.haltReason;
        results.push(result);
        answered.set(key, result);
      }
      return {
        status: stopReason === null ? 'COMPLETED' : 'STOPPED',
        stopReason,
        results,
        attemptsUsed: this.#run.budget.used - before,
        attemptsRemaining: this.#run.budget.remaining(this.#phase),
      };
    } finally {
      this.#busy = false;
    }
  }

  #cached(input: ExperimentInput): InputResult | null {
    const hit = this.#run.evidence.successesFor(input).find((observation) => observation.phase === 'TRAIN');
    return hit
      ? { input, outcome: 'CACHED', actualCents: hit.actualCents, errorCode: null, observationIds: [hit.id] }
      : null;
  }

  async #submit(
    input: ExperimentInput,
    purpose: string,
    repeating: boolean,
    signal: AbortSignal,
    onAttempt?: AttemptHook,
  ): Promise<InputResult> {
    const observationIds: string[] = [];
    let kind: AttemptKind = repeating ? 'REPEAT' : 'FIRST';
    let last: Observation | undefined;
    for (;;) {
      if (!this.#run.budget.tryConsume(this.#phase)) break;
      const observation = await this.#browser.execute(input, signal);
      if (observation.phase !== this.#phase || inputFingerprint(observation.input) !== inputFingerprint(input)) {
        throw new Error('browser session returned evidence for another phase or input');
      }
      const known = this.#run.evidence.successesFor(input);
      const record = this.#run.evidence.recordAttempt(observation, kind, purpose);
      last = record.observation;
      observationIds.push(last.id);
      await onAttempt?.(record);
      if (last.status === 'OK') {
        const price = last.actualCents;
        if (known.some((earlier) => earlier.actualCents !== price)) this.#run.markNondeterministic();
        break;
      }
      const code = codeOf(last);
      // At most one retry, only for a transient failure, from a fresh form.
      if (kind === 'RETRY' || code === null || !isTransientFailure(code) || signal.aborted) break;
      kind = 'RETRY';
    }

    if (!last) {
      return { input, outcome: 'NOT_ATTEMPTED', actualCents: null, errorCode: 'BUDGET_EXCEEDED', observationIds };
    }
    const code = codeOf(last);
    if (code !== null && isHaltingFailure(code)) this.#halt = code;
    return {
      input,
      outcome: last.status === 'OK' ? 'OBSERVED' : 'FAILED',
      actualCents: last.actualCents,
      errorCode: last.errorCode,
      observationIds,
    };
  }
}
