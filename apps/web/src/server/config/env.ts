// Pure parsers for server environment variables. They take the source object as an argument
// and report variable NAMES only: a value must never reach an error message or a log.
import { z } from 'zod';

export type EnvSource = Readonly<Record<string, string | undefined>>;

export type EnvResult<T> = { ok: true; config: T } | { ok: false; invalid: string[] };

export const GATEWAY_BASE_URL = 'https://apissidevbuddy-qa.ssidecisions.com/litellm/v1';
/** Organizer allowlist. Change only after `/models` shows different spellings. */
export const SONNET_ALIAS = 'claude-sonnet-5-5';
export const HAIKU_ALIAS = 'claude-haiku';

const blankToUndefined = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankToUndefined, schema.optional());
const withDefault = <T extends z.ZodType>(schema: T, fallback: string) =>
  z.preprocess((value) => blankToUndefined(value) ?? fallback, schema);

const intBetween = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d{1,9}$/)
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));

const boundedInt = (min: number, max: number, fallback: number) => withDefault(intBetween(min, max), String(fallback));

const flag = (fallback: 'true' | 'false') =>
  withDefault(
    z.enum(['true', 'false']).transform((value) => value === 'true'),
    fallback,
  );

/** Decimal USD to integer micro-USD without floating point arithmetic. */
export function usdToMicroUsd(text: string): number | undefined {
  const match = /^(\d{1,6})(?:\.(\d{1,6}))?$/.exec(text);
  if (!match) return undefined;
  const [, whole = '0', fraction = ''] = match;
  return Number(whole) * 1_000_000 + Number(fraction.padEnd(6, '0'));
}

const usdCap = (maxUsd: number, fallback: number) =>
  withDefault(
    z.string().transform((text, context) => {
      const micro = usdToMicroUsd(text);
      if (micro === undefined || micro > maxUsd * 1_000_000) {
        context.addIssue({ code: 'custom', message: 'out of range' });
        return z.NEVER;
      }
      return micro;
    }),
    String(fallback),
  );

const rate = optional(z.string().regex(/^\d{1,6}(\.\d{1,6})?$/));

/** An exact origin: HTTPS, or plain HTTP for localhost when not running on a hosted deployment. */
export function isAllowedOrigin(value: string, hosted: boolean): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.origin !== value) return false; // rejects paths, credentials, query, fragment, trailing slash
  if (url.protocol === 'https:') return true;
  return !hosted && url.protocol === 'http:' && url.hostname === 'localhost';
}

const origin = (hosted: boolean) => z.string().refine((value) => isAllowedOrigin(value, hosted));

const secret32 = z
  .string()
  .regex(/^[A-Za-z0-9+/_-]+={0,2}$/)
  .refine((value) => Buffer.from(value, 'base64').length >= 32);

const namespace = withDefault(z.string().regex(/^[a-z0-9-]{3,64}$/), 'rulezero-agentathon-2026');

function parse<T extends z.ZodType>(schema: T, source: unknown): EnvResult<z.output<T>> {
  const result = schema.safeParse(source);
  if (result.success) return { ok: true, config: result.data };
  const invalid = [...new Set(result.error.issues.map((issue) => String(issue.path[0] ?? 'environment')))].sort();
  return { ok: false, invalid };
}

/** Vercel Marketplace may inject KV_REST_API_* names; map them explicitly. */
function withStorageAliases(source: EnvSource): EnvSource {
  const pick = (a: string, b: string) => (blankToUndefined(source[a]) === undefined ? source[b] : source[a]);
  return {
    ...source,
    UPSTASH_REDIS_REST_URL: pick('UPSTASH_REDIS_REST_URL', 'KV_REST_API_URL'),
    UPSTASH_REDIS_REST_TOKEN: pick('UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_TOKEN'),
  };
}

const storageShape = {
  UPSTASH_REDIS_REST_URL: z.url({ protocol: /^https$/ }),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1),
  CONTEST_NAMESPACE: namespace,
};

export type StorageEnv = z.output<z.ZodObject<typeof storageShape>>;

export function parseStorageEnv(source: EnvSource): EnvResult<StorageEnv> {
  return parse(z.object(storageShape), withStorageAliases(source));
}

function webSchema(hosted: boolean) {
  return z
    .object({
      ...storageShape,
      APP_ORIGIN: origin(hosted),
      TARGET_PUBLIC_ORIGIN: origin(hosted),
      LITELLM_BASE_URL: z.literal(GATEWAY_BASE_URL),
      LITELLM_API_KEY: z.string().trim().min(1),
      LITELLM_MODEL: z.literal(SONNET_ALIAS),
      LITELLM_FAST_MODEL: z.literal(HAIKU_ALIAS),
      SESSION_SIGNING_SECRET: secret32,
      BUDGET_PHASE: withDefault(z.enum(['development', 'judging']), 'development'),
      RUNS_PAUSED: flag('true'),
      ENABLE_API_FALLBACK: flag('false'),
      // Defaults are the runtime limits; maxima are absolute MVP ceilings.
      MAX_ACTIVE_RUNS: boundedInt(1, 1, 1),
      MAX_RUN_MODEL_CALLS: boundedInt(1, 15, 12),
      MAX_RUN_TOKENS: boundedInt(1, 50_000, 40_000),
      MAX_RUN_TARGET_ATTEMPTS: boundedInt(1, 100, 100),
      MAX_RUN_DURATION_MS: boundedInt(1_000, 180_000, 180_000),
      MAX_REFINEMENT_ROUNDS: boundedInt(1, 3, 3),
      HOLDOUT_ATTEMPTS: boundedInt(20, 30, 30),
      MAX_MANUAL_COMPARES: boundedInt(0, 5, 5),
      LEASE_TTL_SECONDS: boundedInt(300, 600, 360),
      MAX_GATEWAY_RPM: boundedInt(1, 45, 45),
      DEV_MAX_COST_USD: usdCap(8, 8),
      JUDGING_MAX_COST_USD: usdCap(15, 15),
      CONTEST_LOCAL_MAX_COST_USD: usdCap(23, 23),
      SONNET_INPUT_USD_PER_MILLION: rate,
      SONNET_OUTPUT_USD_PER_MILLION: rate,
      HAIKU_INPUT_USD_PER_MILLION: rate,
      HAIKU_OUTPUT_USD_PER_MILLION: rate,
      GLOBAL_MAX_MODEL_CALLS: optional(intBetween(1, 100_000)),
      DEV_MAX_MODEL_CALLS: optional(intBetween(1, 100_000)),
      JUDGING_MAX_MODEL_CALLS: optional(intBetween(1, 100_000)),
      GLOBAL_MAX_TARGET_ATTEMPTS: boundedInt(1, 100_000, 5_000),
      BUDGET_ENFORCEMENT_MODE: withDefault(z.enum(['verified-price', 'conservative-call-cap']), 'verified-price'),
      RETENTION_HOURS: boundedInt(1, 24, 24),
    })
    .refine((env) => env.LEASE_TTL_SECONDS * 1000 > env.MAX_RUN_DURATION_MS, { path: ['LEASE_TTL_SECONDS'] });
}

export type WebEnv = z.output<ReturnType<typeof webSchema>>;

export function parseWebEnv(source: EnvSource): EnvResult<WebEnv> {
  const hosted = Boolean(source['VERCEL_ENV']);
  const result = parse(webSchema(hosted), withStorageAliases(source));
  // Preview deployments never get paid traffic, whatever the variables say.
  if (result.ok && source['VERCEL_ENV'] === 'preview') {
    return { ok: true, config: { ...result.config, RUNS_PAUSED: true } };
  }
  return result;
}

/** Reasons that paid public runs must stay closed. An empty list does not replace owner approval. */
export function paidRunBlockers(env: WebEnv): string[] {
  const blockers: string[] = [];
  if (env.RUNS_PAUSED) blockers.push('RUNS_PAUSED');
  for (const name of ['GLOBAL_MAX_MODEL_CALLS', 'DEV_MAX_MODEL_CALLS', 'JUDGING_MAX_MODEL_CALLS'] as const) {
    if (env[name] === undefined) blockers.push(`${name} missing`);
  }
  if (env.BUDGET_ENFORCEMENT_MODE === 'verified-price') {
    for (const name of [
      'SONNET_INPUT_USD_PER_MILLION',
      'SONNET_OUTPUT_USD_PER_MILLION',
      'HAIKU_INPUT_USD_PER_MILLION',
      'HAIKU_OUTPUT_USD_PER_MILLION',
    ] as const) {
      if (env[name] === undefined) blockers.push(`${name} missing`);
    }
  }
  return blockers;
}

/** Proof that the owner enabled one run. Only `parseOwnerRunEnv` makes one. */
export interface OwnerRunApproval {
  /** The one ledger run ID this approval may admit, once. */
  readonly runId: string;
  /** What a caller of the temporary entry point must present. Never log it. */
  readonly token: string;
}

const OWNER_RUN_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

/**
 * Temporary, for the one owner-approved run while runs stay paused; removed before release.
 * Disabled (undefined) unless both values are well formed, and always on a preview deployment.
 */
export function parseOwnerRunEnv(source: EnvSource): OwnerRunApproval | undefined {
  const runId = source['OWNER_RUN_ID'] ?? '';
  const token = source['OWNER_RUN_TOKEN'] ?? '';
  const environment = blankToUndefined(source['VERCEL_ENV']);
  if (environment !== undefined && environment !== 'production') return undefined;
  if (!OWNER_RUN_ID.test(runId) || !/^[A-Za-z0-9_-]{32,256}$/.test(token)) return undefined;
  return Object.freeze({ runId, token });
}

export interface SpikeEnv {
  token: string;
  targetOrigin: string;
}

/**
 * Deployment-only diagnostic routes. Disabled (undefined) unless the owner sets a long random
 * SPIKE_TOKEN while runs are paused. They never call a model.
 */
export function parseSpikeEnv(source: EnvSource): SpikeEnv | undefined {
  const token = source['SPIKE_TOKEN'] ?? '';
  const targetOrigin = source['TARGET_PUBLIC_ORIGIN'] ?? '';
  if (token.length < 32 || source['RUNS_PAUSED'] === 'false') return undefined;
  if (!isAllowedOrigin(targetOrigin, Boolean(source['VERCEL_ENV']))) return undefined;
  return { token, targetOrigin };
}
