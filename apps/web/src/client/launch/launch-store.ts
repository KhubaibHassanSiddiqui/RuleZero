// Starting runs, kept outside React so that a double click, a remount (including Strict Mode) or
// in-app navigation can never create or execute twice. It holds, in memory only: the challenge link,
// a create request that has not been answered (with its idempotency key), and the held execute of each
// run. A reload loses all of it, and nothing is then started again by itself.
//
// Nothing here runs on its own: every request that starts something is the direct result of a call
// made for a click.
import type { ApiClient, ApiFailure, ApiResult, NewChallenge } from '../api/client';
import { needsSession } from '../api/client';
import type { ErrorContext } from '../api/errors';
import type { RunMemory } from '../storage';

export type ChallengeSource = 'instant' | 'custom' | 'pasted' | 'registered';

export interface HeldChallenge {
  readonly url: string;
  /** Known only from creating the challenge or from the hand-off. */
  readonly expiresAt: string | null;
  readonly source: ChallengeSource;
}

export type LaunchStep = 'idle' | 'checking' | 'session' | 'challenge' | 'creating';

export interface LaunchProblem {
  readonly context: ErrorContext;
  readonly failure: ApiFailure;
}

export type ExecuteState =
  /** The held request is open. */
  | { readonly state: 'sending' }
  /** The server answered with a snapshot or said the run is already executing. */
  | { readonly state: 'answered' }
  /** The server refused. The snapshot says what the run is now. */
  | { readonly state: 'refused'; readonly failure: ApiFailure }
  /** The held request broke. The run may still be executing: only reads can tell. */
  | { readonly state: 'lost'; readonly failure: ApiFailure };

export interface RunHandle {
  /** The challenge link, for as long as this page holds it. */
  readonly challenge: HeldChallenge | null;
  readonly execute: ExecuteState | null;
}

export interface LaunchState {
  readonly step: LaunchStep;
  /** A challenge not yet used by a run. A refused create keeps it, so that none is wasted. */
  readonly challenge: HeldChallenge | null;
  /** A create whose reply was lost. Only the identical request may be sent again. */
  readonly pending: { readonly challenge: HeldChallenge; readonly idempotencyKey: string } | null;
  readonly problem: LaunchProblem | null;
  /** Why nothing was sent: the health check made just before starting. */
  readonly blocked: 'paused' | 'unavailable' | null;
  readonly runs: Readonly<Record<string, RunHandle>>;
}

const INITIAL: LaunchState = {
  step: 'idle',
  challenge: null,
  pending: null,
  problem: null,
  blocked: null,
  runs: {},
};

/** The run that was created, or null when none was; the state then says why. */
export type LaunchResult = { readonly runId: string } | null;

/** A definite refusal wrote nothing. Anything else leaves the outcome unknown. */
const AMBIGUOUS_CODES = new Set(['STORAGE_UNAVAILABLE', 'INTERNAL']);
const isAmbiguous = (failure: ApiFailure): boolean => failure.kind !== 'api' || AMBIGUOUS_CODES.has(failure.code);

export interface LaunchDependencies {
  readonly api: ApiClient;
  readonly memory: RunMemory;
  readonly newKey: () => string;
  readonly now?: () => number;
}

export function createLaunchStore(dependencies: LaunchDependencies) {
  const { api, memory, newKey } = dependencies;
  const now = dependencies.now ?? Date.now;
  let state: LaunchState = INITIAL;
  const listeners = new Set<() => void>();
  /** Set synchronously, so that a second click in the same tick is already refused. */
  let launching = false;
  const executing = new Map<string, Promise<void>>();

  const set = (patch: Partial<LaunchState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  const setRun = (runId: string, patch: Partial<RunHandle>) => {
    const previous = state.runs[runId] ?? { challenge: null, execute: null };
    set({ runs: { ...state.runs, [runId]: { ...previous, ...patch } } });
  };

  const expired = (challenge: HeldChallenge): boolean =>
    challenge.expiresAt !== null && Date.parse(challenge.expiresAt) <= now();

  /** Renews the session once when the server says it is needed, then repeats the refused request. */
  async function withSession<T>(call: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> {
    const first = await call();
    if (first.ok || !needsSession(first.failure)) return first;
    const renewed = await api.session();
    return renewed.ok ? call() : first;
  }

  async function exclusive(work: () => Promise<LaunchResult>): Promise<LaunchResult> {
    if (launching) return null;
    launching = true;
    set({ step: 'checking', problem: null, blocked: null });
    try {
      return await work();
    } finally {
      launching = false;
      set({ step: 'idle' });
    }
  }

  /** Checked just before starting, so that nothing is created while the service is paused. */
  async function ready(): Promise<boolean> {
    const health = await api.health();
    if (health !== 'available') {
      set({ blocked: health });
      return false;
    }
    set({ step: 'session' });
    const session = await api.session();
    if (!session.ok) {
      set({ problem: { context: 'session', failure: session.failure } });
      return false;
    }
    return true;
  }

  function execute(runId: string): Promise<void> {
    const running = executing.get(runId);
    if (running) return running;
    setRun(runId, { execute: { state: 'sending' } });
    const request = api
      .execute(runId)
      .then((result) => {
        if (result.ok) setRun(runId, { execute: { state: 'answered' } });
        else {
          const refused = result.failure.kind === 'api';
          setRun(runId, { execute: { state: refused ? 'refused' : 'lost', failure: result.failure } });
        }
      })
      .finally(() => {
        executing.delete(runId);
      });
    executing.set(runId, request);
    return request;
  }

  async function createRun(challenge: HeldChallenge, idempotencyKey: string): Promise<LaunchResult> {
    set({ step: 'creating', pending: { challenge, idempotencyKey }, challenge: null });
    memory.markCreateSent();
    const created = await withSession(() => api.createRun(challenge.url, idempotencyKey));
    if (!created.ok) {
      const { failure } = created;
      const problem: LaunchProblem = { context: 'create', failure };
      // The same request, with the same key, can then only ever name the same run.
      if (isAmbiguous(failure)) set({ problem });
      else {
        memory.clearCreateSent();
        const unusable = failure.kind === 'api' && failure.code === 'INVALID_INPUT';
        set({ problem, pending: null, challenge: unusable ? null : challenge });
      }
      return null;
    }
    const { runId } = created.data;
    memory.clearCreateSent();
    memory.rememberRun(runId);
    set({ pending: null });
    setRun(runId, { challenge });
    // Held open while the run works. It is not awaited, so that progress can be shown.
    void execute(runId);
    return { runId };
  }

  return {
    getState: (): LaunchState => state,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** Instant Discovery: a new random challenge, one run, one execute. */
    startInstant(): Promise<LaunchResult> {
      return exclusive(async () => {
        if (state.pending) return null;
        if (!(await ready())) return null;
        const unused = state.challenge;
        if (unused && unused.source === 'instant' && !expired(unused)) return createRun(unused, newKey());
        set({ step: 'challenge' });
        const result = await withSession<NewChallenge>(() => api.createChallenge());
        if (!result.ok) {
          set({ problem: { context: 'challenge', failure: result.failure } });
          return null;
        }
        const { challengeUrl, expiresAt } = result.data;
        return createRun({ url: challengeUrl, expiresAt, source: 'instant' }, newKey());
      });
    },

    /** A custom or pasted challenge. */
    startWithChallenge(challenge: HeldChallenge): Promise<LaunchResult> {
      return exclusive(async () => {
        if (state.pending) return null;
        if (!(await ready())) return null;
        return createRun(challenge, newKey());
      });
    },

    /** Sends the unanswered create again, unchanged. The server returns the same run if it exists. */
    resendCreate(): Promise<LaunchResult> {
      return exclusive(async () => {
        const { pending } = state;
        if (!pending) return null;
        if (!(await ready())) return null;
        return createRun(pending.challenge, pending.idempotencyKey);
      });
    },

    /** Gives up on an unanswered create. A run it may have made still counts until it expires. */
    discardPending(): void {
      if (launching) return;
      memory.clearCreateSent();
      set({ pending: null, problem: null });
    },

    /** A link received from the hand-off page, held until the person starts discovery. */
    holdCustomChallenge(challengeUrl: string, expiresAt: string): void {
      set({ challenge: { url: challengeUrl, expiresAt, source: 'custom' }, problem: null, blocked: null });
    },

    forgetChallenge(): void {
      set({ challenge: null });
    },

    /**
     * For the explicit button on a run whose snapshot was just read as QUEUED. While this page's
     * execute is open, a further call joins it and sends nothing.
     */
    executeQueued(runId: string): Promise<void> {
      return execute(runId);
    },
  };
}

export type LaunchStore = ReturnType<typeof createLaunchStore>;
