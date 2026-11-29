import type { EnvResult, WebEnv } from '../config/env';

export interface HealthResponse {
  status: 200 | 503;
  /** `paused` is an addition to docs/06 so docs/14's "safe ready/paused status" is satisfied. */
  body: { status: 'ok'; paused: boolean } | { status: 'unavailable' };
}

/** What one storage read established: it answered, and whether its pause flag is set. */
export interface StorageState {
  readonly paused: boolean;
}

/** How long one instance reuses a reading, so that health requests cannot spend a command each. */
export const HEALTH_CACHE_MS = 5_000;

/**
 * Keeps the last reading, a failed one included, and lets simultaneous callers share one read. The
 * cache belongs to one server instance: another instance reads for itself.
 */
export function cachedStorageState(
  read: (config: WebEnv) => Promise<StorageState>,
  options: { ttlMs?: number; now?: () => number } = {},
): (config: WebEnv) => Promise<StorageState> {
  const ttlMs = options.ttlMs ?? HEALTH_CACHE_MS;
  const now = options.now ?? Date.now;
  let held: { reading: Promise<StorageState>; until: number } | undefined;
  return (config) => {
    if (held && now() < held.until) return held.reading;
    held = { reading: read(config), until: now() + ttlMs };
    return held.reading;
  };
}

/**
 * Never reveals which check failed, never calls the model gateway. Paused means either the
 * environment setting or the shared storage flag, which stops runs without a redeployment.
 */
export async function checkHealth(
  env: EnvResult<WebEnv>,
  read: (config: WebEnv) => Promise<StorageState>,
): Promise<HealthResponse> {
  if (!env.ok) return { status: 503, body: { status: 'unavailable' } };
  try {
    const state = await read(env.config);
    return { status: 200, body: { status: 'ok', paused: env.config.RUNS_PAUSED || state.paused } };
  } catch {
    // The cause is not reported: a storage error could name the database.
    return { status: 503, body: { status: 'unavailable' } };
  }
}
