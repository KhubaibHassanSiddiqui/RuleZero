import { describe, expect, it } from 'vitest';
import { parseTargetEnv } from '../../src/server/env';

const good = { TARGET_PUBLIC_ORIGIN: 'http://localhost:3001', TARGET_CHALLENGE_KEY: Buffer.alloc(32, 7).toString('base64') };

describe('target environment', () => {
  it('accepts an exact origin and a 32 byte key', () => {
    expect(parseTargetEnv(good)).toMatchObject({ ok: true });
  });

  it.each([
    [{ TARGET_CHALLENGE_KEY: '' }, 'TARGET_CHALLENGE_KEY'],
    [{ TARGET_CHALLENGE_KEY: Buffer.alloc(31).toString('base64') }, 'TARGET_CHALLENGE_KEY'],
    [{ TARGET_PUBLIC_ORIGIN: 'http://example.com' }, 'TARGET_PUBLIC_ORIGIN'],
    [{ VERCEL_ENV: 'production' }, 'TARGET_PUBLIC_ORIGIN'],
    [{ LITELLM_API_KEY: 'fake' }, 'LITELLM_API_KEY'],
    [{ SESSION_SIGNING_SECRET: 'fake' }, 'SESSION_SIGNING_SECRET'],
  ])('rejects %j by name only', (override, name) => {
    expect(parseTargetEnv({ ...good, ...override })).toEqual({ ok: false, invalid: [name] });
  });
});
