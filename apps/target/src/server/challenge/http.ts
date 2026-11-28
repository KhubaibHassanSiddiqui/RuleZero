// HTTP boundary of the target: validate first, answer with safe errors, never log the token,
// the settings or a request body.
import { randomUUID } from 'node:crypto';
import { parseTargetEnv, type EnvSource } from '../env';
import { challengeConfigSchema, CONFIG_FIELDS, type ConfigField } from './config';
import { explainRedundantSettings, quoteCents } from './oracle';
import { quoteInputSchema } from './quote-input';
import { randomChallengeConfig } from './random';
import { z } from 'zod';
import { MAX_CHALLENGE_URL_CHARS, openChallenge, sealChallenge } from './token';

export const MAX_BODY_BYTES = 1_024;

const ERRORS = {
  INVALID_INPUT: { status: 400, message: 'The request is not valid.' },
  NOT_FOUND: { status: 404, message: 'This challenge is not available.' },
  NOT_READY: { status: 503, message: 'The pricing desk is not available.' },
} as const;

const respond = (body: unknown, status: number): Response =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

function failure(code: keyof typeof ERRORS, fields?: readonly ConfigField[]): Response {
  const { status, message } = ERRORS[code];
  return respond(
    { error: { code, message, retryable: false, requestId: randomUUID(), ...(fields ? { fields } : {}) } },
    status,
  );
}

function readConfig(env: EnvSource): { publicOrigin: string; challengeKey: Buffer } | null {
  const parsed = parseTargetEnv(env);
  if (parsed.ok) return parsed.config;
  console.warn(JSON.stringify({ event: 'target_config_invalid', variables: parsed.invalid }));
  return null;
}

/** Reads at most MAX_BODY_BYTES of a JSON request; undefined for anything else. */
async function readJson(request: Request): Promise<unknown> {
  if (!/^application\/json\s*(;|$)/i.test(request.headers.get('content-type') ?? '')) return undefined;
  const reader = request.body?.getReader();
  if (!reader) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return undefined;
      }
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    // Aborted upload or malformed JSON: both are invalid input.
    return undefined;
  }
}

export async function handleCreateChallenge(request: Request, env: EnvSource, nowMs: number): Promise<Response> {
  const config = readConfig(env);
  if (!config) return failure('NOT_READY');

  const settings = challengeConfigSchema.safeParse(await readJson(request));
  if (!settings.success) {
    // Field names only, from a fixed list; submitted values and unknown keys are not echoed.
    const rejected = new Set(settings.error.issues.map((issue) => issue.path[0]));
    return failure(
      'INVALID_INPUT',
      CONFIG_FIELDS.filter((field) => rejected.has(field)),
    );
  }

  const { token, expiresAtMs } = sealChallenge(settings.data, config.challengeKey, nowMs);
  const challengeUrl = `${config.publicOrigin}/challenge/${token}`;
  if (challengeUrl.length > MAX_CHALLENGE_URL_CHARS) {
    console.warn(JSON.stringify({ event: 'challenge_url_too_long', variables: ['TARGET_PUBLIC_ORIGIN'] }));
    return failure('NOT_READY');
  }
  return respond(
    {
      challengeUrl,
      expiresAt: new Date(expiresAtMs).toISOString(),
      notes: explainRedundantSettings(settings.data),
    },
    201,
  );
}

const noSettingsSchema = z.strictObject({});

/**
 * A challenge with settings generated here. The caller chooses nothing and learns nothing: no
 * settings, no seed and no notes about them, only the opaque link and when it expires.
 */
export async function handleCreateRandomChallenge(request: Request, env: EnvSource, nowMs: number): Promise<Response> {
  const config = readConfig(env);
  if (!config) return failure('NOT_READY');
  if (!noSettingsSchema.safeParse(await readJson(request)).success) return failure('INVALID_INPUT');
  const { token, expiresAtMs } = sealChallenge(randomChallengeConfig(), config.challengeKey, nowMs);
  const challengeUrl = `${config.publicOrigin}/challenge/${token}`;
  if (challengeUrl.length > MAX_CHALLENGE_URL_CHARS) {
    console.warn(JSON.stringify({ event: 'challenge_url_too_long', variables: ['TARGET_PUBLIC_ORIGIN'] }));
    return failure('NOT_READY');
  }
  return respond({ challengeUrl, expiresAt: new Date(expiresAtMs).toISOString() }, 201);
}

export async function handleCalculate(
  request: Request,
  token: string,
  env: EnvSource,
  nowMs: number,
): Promise<Response> {
  const config = readConfig(env);
  if (!config) return failure('NOT_READY');
  const settings = openChallenge(token, config.challengeKey, nowMs);
  if (!settings) return failure('NOT_FOUND');
  const input = quoteInputSchema.safeParse(await readJson(request));
  if (!input.success) return failure('INVALID_INPUT');
  return respond({ finalPriceCents: quoteCents(settings, input.data) }, 200);
}

/** For the challenge page: reveals only whether the link works. */
export function challengeAvailability(
  token: string,
  env: EnvSource,
  nowMs = Date.now(),
): 'open' | 'missing' | 'not-ready' {
  const config = readConfig(env);
  if (!config) return 'not-ready';
  return openChallenge(token, config.challengeKey, nowMs) ? 'open' : 'missing';
}
