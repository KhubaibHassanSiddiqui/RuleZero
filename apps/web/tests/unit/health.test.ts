import { describe, expect, it, vi } from 'vitest';
import { parseWebEnv } from '../../src/server/config/env';
import { cachedStorageState, checkHealth, HEALTH_CACHE_MS } from '../../src/server/infrastructure/health';
import { readStorageState } from '../../src/server/infrastructure/redis/storage-state';
import { fakeWebEnv } from '../fakes/web-env';

const unavailable = { status: 503, body: { status: 'unavailable' } };
const open = () => Promise.resolve({ paused: false });
const unpaused = () => parseWebEnv(fakeWebEnv({ RUNS_PAUSED: 'false' }));

describe('health', () => {
  it('is ready and reports paused when config and storage are good', async () => {
    const result = await checkHealth(parseWebEnv(fakeWebEnv()), open);
    expect(result).toEqual({ status: 200, body: { status: 'ok', paused: true } });
    expect(await checkHealth(unpaused(), open)).toEqual({ status: 200, body: { status: 'ok', paused: false } });
  });

  it('reports the shared storage pause flag although the environment is not paused', async () => {
    const result = await checkHealth(unpaused(), () => Promise.resolve({ paused: true }));
    expect(result).toEqual({ status: 200, body: { status: 'ok', paused: true } });
  });

  it('is unavailable for invalid config without touching storage', async () => {
    const read = vi.fn(open);
    expect(await checkHealth(parseWebEnv({}), read)).toEqual(unavailable);
    expect(read).not.toHaveBeenCalled();
  });

  it('is unavailable when storage throws', async () => {
    expect(await checkHealth(parseWebEnv(fakeWebEnv()), () => Promise.reject(new Error('down')))).toEqual(unavailable);
  });
});

describe('storage state', () => {
  const reading = (value: unknown) => {
    const keys: string[] = [];
    const reader = {
      get: (key: string) => {
        keys.push(key);
        return Promise.resolve(value);
      },
      hget: () => Promise.reject(new Error('unused')),
      exists: () => Promise.reject(new Error('unused')),
    };
    return { keys, state: readStorageState(reader, 'some-namespace') };
  };

  it('reads the one pause key of the contest namespace, and only the value 1 pauses', async () => {
    const set = reading('1');
    expect(await set.state).toEqual({ paused: true });
    expect(set.keys).toEqual(['rz:v2:some-namespace:paused']);
    for (const value of [null, undefined, '0', 'true', '']) {
      expect(await reading(value).state, String(value)).toEqual({ paused: false });
    }
  });
});

describe('cached storage state', () => {
  const config = () => {
    const parsed = unpaused();
    if (!parsed.ok) throw new Error('invalid test environment');
    return parsed.config;
  };

  it('reads once per window, however many callers ask at the same time', async () => {
    let at = 0;
    const read = vi.fn(open);
    const cached = cachedStorageState(read, { now: () => at });
    await Promise.all(Array.from({ length: 50 }, () => cached(config())));
    at = HEALTH_CACHE_MS - 1;
    await cached(config());
    expect(read).toHaveBeenCalledTimes(1);
    at = HEALTH_CACHE_MS;
    await cached(config());
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('keeps a failed reading for the window too, then reads again', async () => {
    let at = 0;
    const read = vi.fn(open).mockImplementationOnce(() => Promise.reject(new Error('down')));
    const cached = cachedStorageState(read, { now: () => at });
    for (let index = 0; index < 5; index += 1) await expect(cached(config())).rejects.toThrow('down');
    expect(read).toHaveBeenCalledTimes(1);
    at = HEALTH_CACHE_MS;
    expect(await cached(config())).toEqual({ paused: false });
  });
});
