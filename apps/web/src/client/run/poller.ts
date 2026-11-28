// Reads one run: snapshot, then the events after the cursor, again at once only while there are
// more. One tick at a time, ordered by `seq` without duplicates, until the run is terminal and its
// events are read. It only reads: it never creates, executes or cancels.
import type { ApiClient, ApiFailure } from '../api/client';
import type { RunEvent } from '../../shared/contract/events';
import type { RunSnapshot } from '../../shared/contract/snapshot';
import { isTerminal } from './status';

export const ACTIVE_INTERVAL_MS = 2_000;
/** A queued run that this page is not executing changes only if someone acts. */
export const QUEUED_INTERVAL_MS = 10_000;
export const HIDDEN_INTERVAL_MS = 10_000;
const MAX_BACKOFF_MS = 30_000;
/** The read limit is counted over a minute, so a refused read waits longer than a failed one. */
const LIMITED_INTERVAL_MS = 20_000;
const MAX_LIMITED_INTERVAL_MS = 60_000;
/** 1,000 events at 100 a page. */
const MAX_PAGES = 10;

export type Connection =
  | 'loading'
  | 'live'
  | 'reconnecting'
  | 'limited'
  /** The run answers 404: missing, expired or not this session's, which are indistinguishable. */
  | 'unavailable'
  /** Terminal and fully read: nothing more is requested. */
  | 'done';

export interface RunFeed {
  readonly snapshot: RunSnapshot | null;
  readonly events: readonly RunEvent[];
  readonly connection: Connection;
  /** The last failed read, cleared by the next good one. */
  readonly failure: ApiFailure | null;
  readonly updatedAt: number | null;
  /** True once every stored event has been read. */
  readonly eventsComplete: boolean;
}

export const EMPTY_FEED: RunFeed = {
  snapshot: null,
  events: [],
  connection: 'loading',
  failure: null,
  updatedAt: null,
  eventsComplete: false,
};

export interface PollerOptions {
  readonly runId: string;
  readonly api: Pick<ApiClient, 'snapshot' | 'events' | 'session'>;
  readonly onChange: (feed: RunFeed) => void;
  /** True while this page's execute for the run is open, which makes a queued run worth watching. */
  readonly expectingStart: () => boolean;
  readonly isHidden: () => boolean;
  readonly schedule: (handler: () => void, ms: number) => unknown;
  readonly unschedule: (handle: unknown) => void;
  readonly now?: () => number;
}

/** Appends events in `seq` order, keeping the first copy of each. */
export function mergeEvents(known: readonly RunEvent[], added: readonly RunEvent[]): readonly RunEvent[] {
  if (added.length === 0) return known;
  const seen = new Set(known.map((event) => event.seq));
  const fresh = added.filter((event) => {
    if (seen.has(event.seq)) return false;
    seen.add(event.seq);
    return true;
  });
  return fresh.length === 0 ? known : [...known, ...fresh].sort((a, b) => a.seq - b.seq);
}

export function createRunPoller(options: PollerOptions) {
  const { runId, api } = options;
  const now = options.now ?? Date.now;
  const abort = new AbortController();
  let feed: RunFeed = EMPTY_FEED;
  let cursor = 0;
  let failures = 0;
  let timer: unknown = null;
  let ticking = false;
  /** A read asked for while one was in flight. */
  let again = false;
  let started = false;
  /** Read through a function: it changes while a read is awaited. */
  const stopped = (): boolean => abort.signal.aborted;

  const publish = (patch: Partial<RunFeed>) => {
    if (stopped()) return;
    feed = { ...feed, ...patch };
    options.onChange(feed);
  };

  const clearTimer = () => {
    if (timer !== null) options.unschedule(timer);
    timer = null;
  };

  const plan = (ms: number) => {
    if (stopped()) return;
    clearTimer();
    const delay = options.isHidden() ? Math.max(ms, HIDDEN_INTERVAL_MS) : ms;
    timer = options.schedule(() => {
      timer = null;
      void tick();
    }, delay);
  };

  const interval = (): number =>
    feed.snapshot?.status === 'QUEUED' && !options.expectingStart() ? QUEUED_INTERVAL_MS : ACTIVE_INTERVAL_MS;

  /** Returns the delay before the next read, or null to stop. */
  const failed = (failure: ApiFailure): number | null => {
    if (failure.kind === 'api' && failure.status === 404) {
      publish({ connection: 'unavailable', failure });
      return null;
    }
    failures += 1;
    if (failure.kind === 'api' && failure.code === 'RATE_LIMIT') {
      publish({ connection: 'limited', failure });
      return Math.min(MAX_LIMITED_INTERVAL_MS, LIMITED_INTERVAL_MS * failures);
    }
    publish({ connection: 'reconnecting', failure });
    return Math.min(MAX_BACKOFF_MS, ACTIVE_INTERVAL_MS * 2 ** Math.min(failures, 4));
  };

  async function readOnce(): Promise<number | null> {
    const snapshot = await api.snapshot(runId, abort.signal);
    if (stopped()) return null;
    if (!snapshot.ok) return failed(snapshot.failure);
    publish({ snapshot: snapshot.data, updatedAt: now() });

    let complete = false;
    for (let page = 0; page < MAX_PAGES && !complete; page += 1) {
      // Nothing new to fetch: spend no read on it.
      if (cursor >= snapshot.data.latestSeq) {
        complete = true;
        break;
      }
      const result = await api.events(runId, cursor, abort.signal);
      if (stopped()) return null;
      if (!result.ok) return failed(result.failure);
      cursor = Math.max(cursor, result.data.nextAfter);
      publish({ events: mergeEvents(feed.events, result.data.events), updatedAt: now() });
      complete = !result.data.hasMore;
    }

    failures = 0;
    if (complete && isTerminal(snapshot.data.status)) {
      publish({ connection: 'done', failure: null, eventsComplete: true });
      return null;
    }
    publish({ connection: 'live', failure: null, eventsComplete: complete });
    return interval();
  }

  async function tick(): Promise<void> {
    if (ticking || stopped()) return;
    ticking = true;
    let delay: number | null = null;
    try {
      delay = await readOnce();
    } finally {
      ticking = false;
    }
    if (again) {
      again = false;
      void tick();
    } else if (delay !== null) plan(delay);
  }

  /** A run page renews its session before reading (docs/17), then reads. */
  async function begin(): Promise<void> {
    const session = await api.session();
    if (stopped()) return;
    if (!session.ok) {
      const delay = failed(session.failure);
      if (delay !== null) {
        timer = options.schedule(() => {
          timer = null;
          void begin();
        }, delay);
      }
      return;
    }
    await tick();
  }

  return {
    start(): void {
      if (started) return;
      started = true;
      void begin();
    },
    /** Reads now, or straight after the read in flight. Never two at once. */
    refresh(): void {
      if (!started || stopped()) return;
      if (ticking) again = true;
      else {
        clearTimer();
        void tick();
      }
    },
    stop(): void {
      clearTimer();
      abort.abort();
    },
    getFeed: (): RunFeed => feed,
  };
}

export type RunPoller = ReturnType<typeof createRunPoller>;
