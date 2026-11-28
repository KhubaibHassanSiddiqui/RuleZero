import { describe, expect, it } from 'vitest';
import { browserProcessEnv } from '../../src/server/infrastructure/browser/launch';

describe('browser subprocess environment', () => {
  it('passes only runtime variables, never credentials', () => {
    const env = browserProcessEnv({
      PATH: '/bin',
      HOME: '/tmp',
      LITELLM_API_KEY: 'fake',
      UPSTASH_REDIS_REST_TOKEN: 'fake',
      SESSION_SIGNING_SECRET: 'fake',
      SPIKE_TOKEN: 'fake',
    });
    expect(env).toEqual({ PATH: '/bin', HOME: '/tmp' });
  });
});
