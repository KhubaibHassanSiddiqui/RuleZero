// Obviously fake values for parser tests.
export function fakeWebEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    APP_ORIGIN: 'http://localhost:3000',
    TARGET_PUBLIC_ORIGIN: 'http://localhost:3001',
    LITELLM_BASE_URL: 'https://apissidevbuddy-qa.ssidecisions.com/litellm/v1',
    LITELLM_API_KEY: 'fake',
    LITELLM_MODEL: 'claude-sonnet-5-5',
    LITELLM_FAST_MODEL: 'claude-haiku',
    UPSTASH_REDIS_REST_URL: 'https://redis.example.invalid',
    UPSTASH_REDIS_REST_TOKEN: 'fake',
    SESSION_SIGNING_SECRET: Buffer.alloc(32, 1).toString('base64'),
    ...overrides,
  };
}
