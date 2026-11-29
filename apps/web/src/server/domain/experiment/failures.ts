// Typed, sanitized failures. A failure carries a code and a stage and nothing else: browser
// error messages can contain the challenge URL, so they are never copied or kept as a cause.

export const FAILURE_CODES = [
  'LAUNCH_FAILED',
  'BROWSER_CLOSED',
  'TARGET_BLOCKED',
  'TARGET_RATE_LIMITED',
  'TARGET_UNSUPPORTED',
  'TARGET_TIMEOUT',
  'TARGET_NAVIGATION_FAILED',
  'TARGET_CALCULATION_FAILED',
  'TARGET_NONDETERMINISTIC',
  'OUTPUT_PARSE_FAILED',
  'OUTPUT_AMBIGUOUS',
  'CANCELLED',
  'DEADLINE_EXCEEDED',
  'BUDGET_EXCEEDED',
  'INVALID_INPUT',
  'INVALID_MAPPING',
  'INVALID_TARGET',
  'NOT_CONFIGURED',
] as const;

export type FailureCode = (typeof FAILURE_CODES)[number];

export const isFailureCode = (value: string): value is FailureCode =>
  (FAILURE_CODES as readonly string[]).includes(value);

/** Worth one retry with fresh form state: the calculation changes nothing on the target. */
const TRANSIENT: ReadonlySet<FailureCode> = new Set([
  'BROWSER_CLOSED',
  'TARGET_TIMEOUT',
  'TARGET_NAVIGATION_FAILED',
  'TARGET_CALCULATION_FAILED',
]);

export const isTransientFailure = (code: FailureCode): boolean => TRANSIENT.has(code);

/** After one of these, no further submission may be made in the batch or session. */
const HALTING: ReadonlySet<FailureCode> = new Set([
  'LAUNCH_FAILED',
  'TARGET_BLOCKED',
  'TARGET_RATE_LIMITED',
  'TARGET_UNSUPPORTED',
  'TARGET_TIMEOUT',
  'TARGET_NONDETERMINISTIC',
  'CANCELLED',
  'DEADLINE_EXCEEDED',
]);

/** The target itself refused or throttled the session: it is asked nothing further (docs/08). */
export const isTargetRefusal = (code: string | null): boolean =>
  code === 'TARGET_BLOCKED' || code === 'TARGET_RATE_LIMITED';

/** Applies to the final attempt, so a timeout here is one that its retry did not clear. */
export const isHaltingFailure = (code: FailureCode): boolean => HALTING.has(code);

export class BrowserFailure extends Error {
  override readonly name = 'BrowserFailure';
  constructor(
    readonly code: FailureCode,
    readonly stage: string,
  ) {
    super(`${code} at ${stage}`);
  }
}

/** Why a signal stopped the work: a deadline (`AbortSignal.timeout`) or a cancellation. */
export const abortCode = (signal: AbortSignal): 'CANCELLED' | 'DEADLINE_EXCEEDED' => {
  const reason: unknown = signal.reason;
  return reason instanceof Error && reason.name === 'TimeoutError' ? 'DEADLINE_EXCEEDED' : 'CANCELLED';
};
