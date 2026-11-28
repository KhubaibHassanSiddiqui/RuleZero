// One set of client objects per page load. They live outside React, so that in-app navigation and
// remounts keep the held execute, the cached export and the comparisons made here. A reload clears
// all of it.
import { createApiClient, type ExportFile, type ApiFailure } from '../api/client';
import { createLaunchStore } from '../launch/launch-store';
import { browserRunMemory } from '../storage';
import type { PageComparison } from '../run/view-model';

export const api = createApiClient();
export const memory = browserRunMemory();
export const launch = createLaunchStore({ api, memory, newKey: () => crypto.randomUUID() });

export function createStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: (): T => value,
    set(next: T): void {
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type ReportState =
  | { readonly state: 'idle' }
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly file: ExportFile }
  | { readonly state: 'error'; readonly failure: ApiFailure };

export const IDLE_REPORT: ReportState = { state: 'idle' };

/** The export of each run, read once: it shares the read limit with polling. */
export const reports = createStore<Readonly<Record<string, ReportState>>>({});

export const putReport = (runId: string, report: ReportState): void => {
  reports.set({ ...reports.get(), [runId]: report });
};

export async function loadReport(runId: string): Promise<void> {
  const current = reports.get()[runId];
  if (current && current.state !== 'error') return;
  putReport(runId, { state: 'loading' });
  const result = await api.exportRun(runId);
  putReport(runId, result.ok ? { state: 'ready', file: result.data } : { state: 'error', failure: result.failure });
}

export type TimedComparison = PageComparison & { readonly at: number };

export const comparisons = createStore<Readonly<Record<string, readonly TimedComparison[]>>>({});

export const NO_COMPARISONS: readonly TimedComparison[] = [];

export const addComparison = (runId: string, comparison: TimedComparison): void => {
  const all = comparisons.get();
  comparisons.set({ ...all, [runId]: [...(all[runId] ?? NO_COMPARISONS), comparison] });
};
