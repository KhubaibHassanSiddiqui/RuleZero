// Shared guards for OWNER-RUN gateway smoke scripts. Never run these in CI.
// They never print the key, request headers or raw response bodies.
const GATEWAY = 'https://apissidevbuddy-qa.ssidecisions.com/litellm/v1';

export const ALIASES = { sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku' };

export function fail(message) {
  console.error(`smoke: ${message}`);
  process.exit(1);
}

export function gatewayConfig() {
  if (process.env.CI) fail('refusing to run in CI.');
  if (process.env.LITELLM_BASE_URL !== GATEWAY) fail('LITELLM_BASE_URL is not the exact organizer URL.');
  const key = (process.env.LITELLM_API_KEY ?? '').trim();
  if (!key) fail('LITELLM_API_KEY is not set in apps/web/.env.local.');
  return { base: GATEWAY, key };
}

export async function call(path, init) {
  const { base, key } = gatewayConfig();
  try {
    return await fetch(`${base}${path}`, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(25_000),
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    });
  } catch (error) {
    return fail(`request failed (${error instanceof Error ? error.name : 'unknown'}). Not retried.`);
  }
}
