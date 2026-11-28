'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createRunPoller, EMPTY_FEED, type RunFeed, type RunPoller } from '../run/poller';
import { api, comparisons, IDLE_REPORT, launch, loadReport, NO_COMPARISONS, reports } from './runtime';

const never = () => () => undefined;

/** False in the server-rendered page, so that no control can be used before it works. */
export const useHydrated = (): boolean =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  );

export const useLaunch = () => useSyncExternalStore(launch.subscribe, launch.getState, launch.getState);

export type Health = 'checking' | 'available' | 'paused' | 'unavailable';

/** Checked when a page opens and when asked. It is deliberately not polled. */
export function useHealth() {
  const [health, setHealth] = useState<Health>('checking');
  const check = useCallback(async () => {
    const result = await api.health();
    setHealth(result);
    return result;
  }, []);
  const recheck = useCallback(() => {
    setHealth('checking');
    return check();
  }, [check]);
  useEffect(() => {
    let live = true;
    void api.health().then((result) => {
      if (live) setHealth(result);
    });
    return () => {
      live = false;
    };
  }, []);
  /** `observe` takes what a launch learned, without another request. */
  return { health, recheck, check, observe: setHealth };
}

export function useRunFeed(runId: string): { feed: RunFeed; refresh: () => void } {
  const [held, setHeld] = useState<{ runId: string; feed: RunFeed }>({ runId, feed: EMPTY_FEED });
  const poller = useRef<RunPoller | null>(null);
  const execute = useLaunch().runs[runId]?.execute?.state ?? null;

  useEffect(() => {
    const created = createRunPoller({
      runId,
      api,
      onChange: (feed) => {
        setHeld({ runId, feed });
      },
      // After a lost execute reply the run may be starting, so it is still watched closely.
      expectingStart: () => {
        const state = launch.getState().runs[runId]?.execute?.state;
        return state === 'sending' || state === 'lost';
      },
      isHidden: () => document.visibilityState === 'hidden',
      schedule: (handler, ms) => window.setTimeout(handler, ms),
      unschedule: (handle) => {
        window.clearTimeout(handle as number);
      },
    });
    poller.current = created;
    created.start();
    const visible = () => {
      if (document.visibilityState === 'visible' && created.getFeed().connection !== 'done') created.refresh();
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      document.removeEventListener('visibilitychange', visible);
      created.stop();
      poller.current = null;
    };
  }, [runId]);

  // The held execute ended or broke: read now rather than at the next interval.
  useEffect(() => {
    if (execute !== null && execute !== 'sending') poller.current?.refresh();
  }, [execute]);

  const refresh = useCallback(() => {
    poller.current?.refresh();
  }, []);
  // Never show one run's data under another run's address.
  return { feed: held.runId === runId ? held.feed : EMPTY_FEED, refresh };
}

export function useReport(runId: string, finished: boolean) {
  const all = useSyncExternalStore(reports.subscribe, reports.get, reports.get);
  const report = all[runId] ?? IDLE_REPORT;
  useEffect(() => {
    // A failed read waits for an explicit retry.
    if (finished && !reports.get()[runId]) void loadReport(runId);
  }, [runId, finished]);
  const retry = useCallback(() => {
    void loadReport(runId);
  }, [runId]);
  return { report, retry };
}

export function useComparisons(runId: string) {
  const all = useSyncExternalStore(comparisons.subscribe, comparisons.get, comparisons.get);
  return all[runId] ?? NO_COMPARISONS;
}

export type Layout = 'wide' | 'medium' | 'narrow';

const WIDE = '(min-width: 1200px)';
const MEDIUM = '(min-width: 768px)';

const layoutNow = (): Layout =>
  window.matchMedia(WIDE).matches ? 'wide' : window.matchMedia(MEDIUM).matches ? 'medium' : 'narrow';

const watchLayout = (changed: () => void) => {
  const queries = [window.matchMedia(WIDE), window.matchMedia(MEDIUM)];
  for (const query of queries) query.addEventListener('change', changed);
  return () => {
    for (const query of queries) query.removeEventListener('change', changed);
  };
};

export const useLayout = (): Layout => useSyncExternalStore(watchLayout, layoutNow, () => 'wide' as const);

/** The current time, updated each second only while `running`. */
export function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [running]);
  return now;
}
