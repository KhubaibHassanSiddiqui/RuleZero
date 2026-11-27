import { describe, expect, it, vi } from 'vitest';
import { parseWebEnv } from '../../src/server/config/env';
import { checkHealth } from '../../src/server/infrastructure/health';
import { isAuthorizedSpike } from '../../src/server/infrastructure/spike-auth';
import { fakeWebEnv } from '../fakes/web-env';

const unavailable = { status: 503, body: { status: 'unavailable' } };

describe('health', () => {
  it('is ready and reports paused when config and storage are good', async () => {
    const result = await checkHealth(parseWebEnv(fakeWebEnv()), () => Promise.resolve(true));
    expect(result).toEqual({ status: 200, body: { status: 'ok', paused: true } });
  });

  it('is unavailable for invalid config without touching storage', async () => {
    const ping = vi.fn(() => Promise.resolve(true));
    expect(await checkHealth(parseWebEnv({}), ping)).toEqual(unavailable);
    expect(ping).not.toHaveBeenCalled();
  });

  it('is unavailable when storage fails or throws', async () => {
    const env = parseWebEnv(fakeWebEnv());
    expect(await checkHealth(env, () => Promise.resolve(false))).toEqual(unavailable);
    expect(await checkHealth(env, () => Promise.reject(new Error('down')))).toEqual(unavailable);
  });
});

describe('spike authorization', () => {
  it('requires the exact bearer token', () => {
    expect(isAuthorizedSpike('Bearer abc', 'abc')).toBe(true);
    for (const header of [null, '', 'abc', 'Bearer abcd', 'bearer abc']) {
      expect(isAuthorizedSpike(header, 'abc')).toBe(false);
    }
  });
});
