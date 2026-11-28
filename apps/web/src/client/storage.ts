// The only things the browser keeps: IDs of recent runs with their times, and the time at which a
// create request was sent and not yet answered. Never a challenge link, a token or an idempotency key.
// Storage may be absent or refuse (private mode); every operation then does nothing.
import { z } from 'zod';
import { uuidSchema } from '../shared/contract/wire';

export const RECENT_RUNS_KEY = 'rulezero.recentRuns';
export const PENDING_CREATE_KEY = 'rulezero.createSentAt';
export const MAX_RECENT_RUNS = 5;
/** docs/17: run data lasts until 24 hours after creation, at least. */
export const RUN_RETENTION_MS = 24 * 60 * 60 * 1_000;
/** A run that was never executed, and its idempotency key, last 15 minutes. */
export const QUEUED_LIFETIME_MS = 15 * 60 * 1_000;

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const recentSchema = z.array(z.strictObject({ runId: uuidSchema, savedAt: z.number().int().min(0) })).max(20);

export type RecentRun = z.infer<typeof recentSchema>[number];

export interface RunMemory {
  recentRuns(): RecentRun[];
  rememberRun(runId: string): void;
  forgetRun(runId: string): void;
  markCreateSent(): void;
  clearCreateSent(): void;
  /** When an unanswered create was sent, if that is recent enough to still matter. */
  unansweredCreateAt(): number | null;
}

export function createRunMemory(
  stores: () => { local: KeyValueStore; session: KeyValueStore } | null,
  now: () => number = Date.now,
): RunMemory {
  const guarded = <T>(read: (found: { local: KeyValueStore; session: KeyValueStore }) => T, otherwise: T): T => {
    try {
      const found = stores();
      return found ? read(found) : otherwise;
    } catch {
      return otherwise;
    }
  };

  const recentRuns = (): RecentRun[] =>
    guarded(({ local }) => {
      const parsed = recentSchema.safeParse(JSON.parse(local.getItem(RECENT_RUNS_KEY) ?? '[]') as unknown);
      return parsed.success ? parsed.data.filter((entry) => now() - entry.savedAt < RUN_RETENTION_MS) : [];
    }, []);

  const save = (runs: RecentRun[]) => {
    guarded(({ local }) => {
      local.setItem(RECENT_RUNS_KEY, JSON.stringify(runs.slice(0, MAX_RECENT_RUNS)));
      return null;
    }, null);
  };

  return {
    recentRuns,
    rememberRun(runId) {
      const others = recentRuns().filter((entry) => entry.runId !== runId);
      save([{ runId, savedAt: now() }, ...others]);
    },
    forgetRun(runId) {
      save(recentRuns().filter((entry) => entry.runId !== runId));
    },
    markCreateSent() {
      guarded(({ session }) => {
        session.setItem(PENDING_CREATE_KEY, String(now()));
        return null;
      }, null);
    },
    clearCreateSent() {
      guarded(({ session }) => {
        session.removeItem(PENDING_CREATE_KEY);
        return null;
      }, null);
    },
    unansweredCreateAt() {
      return guarded(({ session }) => {
        const value = Number(session.getItem(PENDING_CREATE_KEY) ?? Number.NaN);
        return Number.isInteger(value) && now() - value < QUEUED_LIFETIME_MS ? value : null;
      }, null);
    },
  };
}

export const browserRunMemory = (): RunMemory =>
  createRunMemory(() =>
    typeof window === 'undefined' ? null : { local: window.localStorage, session: window.sessionStorage },
  );
