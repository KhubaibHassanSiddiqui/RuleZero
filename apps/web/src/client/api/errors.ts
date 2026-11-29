// Short, fixed explanations of the codes in docs/17 and of a run's `errorCode`. The code itself stays
// visible for support. Nothing here states a number the server did not send: no remaining allowance
// and no retry time.
import type { ApiFailure } from './client';

export type ErrorContext = 'session' | 'challenge' | 'create' | 'execute' | 'read' | 'cancel' | 'compare' | 'export';

/** What the person can usefully do. The UI offers an action only for these. */
export type Recovery = 'retry' | 'new-challenge' | 'start-over' | 'none';

export interface Explanation {
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly recovery: Recovery;
  readonly requestId: string | null;
}

type Text = readonly [title: string, detail: string, recovery: Recovery];

const API_TEXT: Readonly<Record<string, Text>> = {
  INVALID_INPUT: ['Request not accepted', 'The server refused this input.', 'none'],
  ORIGIN_DENIED: ['Request not allowed', 'The session could not be used. Reload the page and try again.', 'retry'],
  NOT_FOUND: [
    'Run not available',
    'This run is not available in this browser session. It may not exist, have expired, or not belong to this session.',
    'start-over',
  ],
  CONFLICT: ['Not possible in the current state', 'The request conflicts with the current state of the run.', 'none'],
  BUSY: ['Service busy', 'Another execution is in progress. Try again later.', 'retry'],
  RATE_LIMIT: ['Too many requests', 'A request limit was reached. Wait before trying again.', 'retry'],
  BUDGET_EXCEEDED: ['Limit reached', 'A run, target or comparison limit has been reached.', 'none'],
  NOT_READY: [
    'Service not accepting this request',
    'Live discovery or comparison is temporarily unavailable. It may be paused, or the target may be unreachable.',
    'retry',
  ],
  STORAGE_UNAVAILABLE: [
    'Storage unavailable',
    'Storage is temporarily unavailable, so nothing unprotected was run.',
    'retry',
  ],
  INTERNAL: ['Unexpected server error', 'The request could not be completed.', 'retry'],
};

const CONTEXT_TEXT: Readonly<Partial<Record<ErrorContext, Readonly<Record<string, Text>>>>> = {
  challenge: {
    NOT_READY: [
      'No challenge could be created',
      'The target did not provide a challenge. It may be unreachable.',
      'retry',
    ],
    RATE_LIMIT: ['Challenge limit reached', 'Too many new challenges were requested. Wait before trying again.', 'retry'],
  },
  create: {
    BUSY: [
      'You already have a run waiting or running',
      'One queued or active run is allowed per session. Open it and finish or cancel it. A run that was never started frees this slot after up to 15 minutes.',
      'retry',
    ],
    RATE_LIMIT: [
      'Run creation limit reached',
      'New runs are limited per browser session, per network and for everyone. Hourly limits reset on the hour. Wait before trying again.',
      'retry',
    ],
    INVALID_INPUT: [
      'Challenge link not accepted',
      'The server accepts only a current challenge link of the configured LegacyMart target.',
      'new-challenge',
    ],
    CONFLICT: ['Request already used', 'This create request no longer matches. Start again.', 'start-over'],
  },
  execute: {
    BUSY: [
      'Another run is executing',
      'Only one execution runs at a time. This run is still queued. Execute it when the other has finished.',
      'retry',
    ],
    NOT_READY: [
      'Execution is not available',
      'The service is not starting runs at the moment, for example while paused. This run is still queued.',
      'retry',
    ],
    RATE_LIMIT: [
      'Execute limit reached',
      'Too many start requests, or this network has used its runs for today (the daily limit resets at midnight UTC). This run is still queued.',
      'retry',
    ],
  },
  compare: {
    BUSY: ['Browser busy', 'The one comparison browser is in use. Try again shortly.', 'retry'],
    CONFLICT: ['Comparison not available', 'A finished run with a frozen model is needed.', 'none'],
    BUDGET_EXCEEDED: ['Comparison limit reached', 'No further manual comparison is available.', 'none'],
    NOT_READY: [
      'Comparison not available',
      'Comparisons are not accepted at the moment, for example while paused.',
      'retry',
    ],
  },
  export: {
    CONFLICT: ['Export not available yet', 'A run can be exported after it has finished.', 'retry'],
    INTERNAL: ['Export failed', 'The server could not provide the export document.', 'retry'],
  },
};

/** Run `errorCode`s and the codes a failed comparison reports. */
const RUN_TEXT: Readonly<Record<string, Text>> = {
  CANCELLED: ['Cancelled', 'The run was cancelled. Evidence recorded before that is kept.', 'start-over'],
  INTERRUPTED: [
    'Execution interrupted',
    'The execution stopped without finishing and is not resumed. The stored evidence is incomplete.',
    'start-over',
  ],
  DEADLINE_EXCEEDED: ['Time limit reached', 'The run reached its time limit before finishing.', 'start-over'],
  INFERENCE_TIME_EXHAUSTED: [
    'Inference time used up',
    'Time reserved for inference ran out, so the work of later rounds was not done.',
    'start-over',
  ],
  BUDGET_EXCEEDED: ['Run limit reached', 'A model-call, token or target-attempt limit stopped further work.', 'none'],
  INSUFFICIENT_EVIDENCE: [
    'Insufficient evidence',
    'Not enough valid observations were collected to support a result.',
    'start-over',
  ],
  NO_VALID_MODEL: ['No valid model', 'No proposed rule model passed validation, so nothing was frozen.', 'start-over'],
  CHALLENGE_NOT_COMPLETED: [
    'Challenge not completed',
    'The frozen model did not complete an adversarial test with new inputs.',
    'start-over',
  ],
  AGENT_UNSUPPORTED: ['Reported as unsupported', 'An agent reported that it could not handle this step.', 'none'],
  TARGET_BLOCKED: ['Target refused access', 'The target blocked the browser. It is not bypassed.', 'new-challenge'],
  TARGET_RATE_LIMITED: ['Target rate limit', 'The target limited requests, so it was not approached again.', 'none'],
  TARGET_UNSUPPORTED: [
    'Target not usable',
    'The page is not the supported pricing form, or the challenge is no longer available. Its link may have expired.',
    'new-challenge',
  ],
  TARGET_TIMEOUT: ['Target timed out', 'The target did not answer in time.', 'new-challenge'],
  TARGET_NAVIGATION_FAILED: ['Target not reached', 'The target page could not be opened.', 'new-challenge'],
  TARGET_CALCULATION_FAILED: ['No price returned', 'The target did not return a price.', 'new-challenge'],
  TARGET_NONDETERMINISTIC: [
    'Target gave inconsistent prices',
    'The same input produced two different prices, so no single rule model can describe this target.',
    'new-challenge',
  ],
  OUTPUT_PARSE_FAILED: ['Price not readable', 'The visible result could not be read as a price.', 'new-challenge'],
  OUTPUT_AMBIGUOUS: ['Price ambiguous', 'The visible result did not identify one price.', 'new-challenge'],
  LAUNCH_FAILED: ['Browser did not start', 'The isolated browser could not be started.', 'start-over'],
  BROWSER_CLOSED: ['Browser closed', 'The isolated browser stopped unexpectedly.', 'start-over'],
  INVALID_TARGET: ['Target not accepted', 'The target is not the accepted challenge page.', 'new-challenge'],
  INVALID_MAPPING: ['Form not mapped', 'The discovered form fields could not be mapped safely.', 'new-challenge'],
  INVALID_INPUT: ['Invalid experiment', 'A proposed experiment was outside the supported input domain.', 'start-over'],
  NOT_CONFIGURED: ['Run not configured', 'Information needed for this step was not stored.', 'none'],
  MODEL_AUTH: ['Model service refused access', 'The model service did not accept the request.', 'none'],
  MODEL_RATE_LIMIT: ['Model service rate limit', 'The model service limited requests.', 'start-over'],
  MODEL_TIMEOUT: ['Model call timed out', 'A model call did not finish in time. It is not retried.', 'start-over'],
  MODEL_UPSTREAM: ['Model service error', 'A model call failed. It is not retried.', 'start-over'],
  MODEL_INVALID_OUTPUT: ['Unusable model reply', 'A model reply could not be used.', 'start-over'],
  MODEL_TRUNCATED: ['Model reply cut off', 'A model reply exceeded its length limit.', 'start-over'],
  SCHEMA_INVALID: ['Unusable agent decision', 'An agent decision did not match the required form.', 'start-over'],
  NOT_JSON: ['Unusable agent decision', 'An agent reply was not the required structured decision.', 'start-over'],
  STORAGE_UNAVAILABLE: [
    'Storage failed during the run',
    'Work stopped because state could not be recorded.',
    'start-over',
  ],
  INTERNAL: ['Unexpected error', 'The run ended because of an unexpected error.', 'start-over'],
};

const from = (code: string, [title, detail, recovery]: Text, requestId: string | null): Explanation => ({
  code,
  title,
  detail,
  recovery,
  requestId,
});

export function explainRunError(code: string): Explanation {
  const known = RUN_TEXT[code];
  return known
    ? from(code, known, null)
    : from(code, ['Run ended with an error', 'No further explanation is available for this code.', 'start-over'], null);
}

export function explainFailure(failure: ApiFailure, context: ErrorContext): Explanation {
  if (failure.kind === 'network') {
    return from(
      'NETWORK',
      ['No reply from the server', 'The connection failed, so the outcome of this request is unknown.', 'retry'],
      null,
    );
  }
  if (failure.kind === 'invalid') {
    return from(
      `HTTP_${failure.status}`,
      ['Unexpected reply', 'The reply was not in the expected form and was not used.', 'retry'],
      null,
    );
  }
  const { code, requestId, status } = failure;
  // A failed comparison reports the domain code of the target (docs/17).
  const text =
    status === 502 ? RUN_TEXT[code] : (CONTEXT_TEXT[context]?.[code] ?? API_TEXT[code] ?? RUN_TEXT[code]);
  return text
    ? from(code, text, requestId)
    : from(code, ['Request failed', 'No further explanation is available for this code.', 'none'], requestId);
}
