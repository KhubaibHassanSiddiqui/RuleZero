// Target server environment. Reports variable names only, never values.
export type EnvSource = Readonly<Record<string, string | undefined>>;

export type TargetEnvResult =
  | { ok: true; config: { publicOrigin: string; challengeKey: Buffer } }
  | { ok: false; invalid: string[] };

/** Credentials that must never be configured on the target project (docs/14). */
const FORBIDDEN = [
  'LITELLM_API_KEY',
  'UPSTASH_REDIS_REST_TOKEN',
  'KV_REST_API_TOKEN',
  'SESSION_SIGNING_SECRET',
] as const;

function isOrigin(value: string, hosted: boolean): boolean {
  try {
    const url = new URL(value);
    if (url.origin !== value) return false;
    return url.protocol === 'https:' || (!hosted && url.protocol === 'http:' && url.hostname === 'localhost');
  } catch {
    return false;
  }
}

export function parseTargetEnv(source: EnvSource): TargetEnvResult {
  const invalid: string[] = FORBIDDEN.filter((name) => (source[name] ?? '') !== '');
  const publicOrigin = source['TARGET_PUBLIC_ORIGIN'] ?? '';
  if (!isOrigin(publicOrigin, Boolean(source['VERCEL_ENV']))) invalid.push('TARGET_PUBLIC_ORIGIN');
  const encoded = source['TARGET_CHALLENGE_KEY'] ?? '';
  const challengeKey = Buffer.from(encoded, 'base64');
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(encoded) || challengeKey.length !== 32) invalid.push('TARGET_CHALLENGE_KEY');
  return invalid.length > 0 ? { ok: false, invalid } : { ok: true, config: { publicOrigin, challengeKey } };
}
