import type { EnvResult, WebEnv } from '../config/env';

export interface HealthResponse {
  status: 200 | 503;
  /** `paused` is an addition to docs/06 so docs/14's "safe ready/paused status" is satisfied. */
  body: { status: 'ok'; paused: boolean } | { status: 'unavailable' };
}

/** Never reveals which check failed, never calls the model gateway. */
export async function checkHealth(env: EnvResult<WebEnv>, ping: (config: WebEnv) => Promise<boolean>): Promise<HealthResponse> {
  if (!env.ok || !(await ping(env.config).catch(() => false))) {
    return { status: 503, body: { status: 'unavailable' } };
  }
  return { status: 200, body: { status: 'ok', paused: env.config.RUNS_PAUSED } };
}
