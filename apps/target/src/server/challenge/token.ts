// Stateless immutable challenge token: base64url(version | IV | ciphertext | tag), AES-256-GCM
// with the target-only key. Neither the token nor its decrypted settings may ever be logged.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { challengeConfigSchema, type ChallengeConfig } from './config';

const VERSION = 1;
const ALGORITHM = 'aes-256-gcm';
/** Binds the ciphertext to this token version and purpose. */
const AAD = Buffer.from(`rulezero:legacymart:challenge:v${VERSION}`, 'utf8');
const IV_BYTES = 12;
const TAG_BYTES = 16;
const NONCE_BYTES = 16;
export const CHALLENGE_LIFETIME_SECONDS = 24 * 60 * 60;
/** Tolerated clock difference between the instance that sealed a token and the one reading it. */
const CLOCK_SKEW_SECONDS = 60;
export const MAX_TOKEN_CHARS = 256;
export const MAX_CHALLENGE_URL_CHARS = 512;

/** Compact setting order inside version 1 payloads. Changing it requires a new version. */
const packConfig = (config: ChallengeConfig) => [
  config.goldDiscountBps,
  config.bulkThresholdCents,
  config.bulkDiscountBps,
  config.weekendGoldBonusBps,
  config.internationalSurchargeCents,
  config.internationalExcludesDiscounts,
  config.discountCapBps,
];

const unpackConfig = ([gold, threshold, bulk, weekend, surcharge, excludes, cap]: unknown[]) => ({
  goldDiscountBps: gold,
  bulkThresholdCents: threshold,
  bulkDiscountBps: bulk,
  weekendGoldBonusBps: weekend,
  internationalSurchargeCents: surcharge,
  internationalExcludesDiscounts: excludes,
  discountCapBps: cap,
});

const payloadSchema = z.strictObject({
  v: z.literal(VERSION),
  /** Random challenge nonce, so identical settings still make distinct challenges. */
  n: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  /** Issued and expiry times, in seconds. */
  i: z.number().int().nonnegative(),
  e: z.number().int().nonnegative(),
  c: z.array(z.unknown()).length(7).transform(unpackConfig).pipe(challengeConfigSchema),
});

export interface SealedChallenge {
  token: string;
  expiresAtMs: number;
}

export function sealChallenge(config: ChallengeConfig, key: Buffer, nowMs: number): SealedChallenge {
  const iat = Math.floor(nowMs / 1_000);
  const exp = iat + CHALLENGE_LIFETIME_SECONDS;
  const nonce = randomBytes(NONCE_BYTES).toString('base64url');
  const payload = { v: VERSION, n: nonce, i: iat, e: exp, c: packConfig(config) };
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(AAD);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const token = Buffer.concat([Buffer.from([VERSION]), iv, ciphertext, cipher.getAuthTag()]).toString('base64url');
  return { token, expiresAtMs: exp * 1_000 };
}

/** Returns null for every kind of rejection, so callers cannot reveal why a token failed. */
export function openChallenge(token: string, key: Buffer, nowMs: number): ChallengeConfig | null {
  if (token.length > MAX_TOKEN_CHARS || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const bytes = Buffer.from(token, 'base64url');
  // Node ignores unused trailing bits; only the canonical spelling of a token is accepted.
  if (bytes.toString('base64url') !== token) return null;
  if (bytes.length <= 1 + IV_BYTES + TAG_BYTES || bytes[0] !== VERSION) return null;

  let decoded: unknown;
  try {
    const decipher = createDecipheriv(ALGORITHM, key, bytes.subarray(1, 1 + IV_BYTES), { authTagLength: TAG_BYTES });
    decipher.setAAD(AAD);
    decipher.setAuthTag(bytes.subarray(bytes.length - TAG_BYTES));
    const ciphertext = bytes.subarray(1 + IV_BYTES, bytes.length - TAG_BYTES);
    decoded = JSON.parse(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8'));
  } catch {
    // Authentication or parsing failed: the expected outcome for a tampered or foreign token.
    return null;
  }

  const payload = payloadSchema.safeParse(decoded);
  if (!payload.success) return null;
  const { i: iat, e: exp, c: config } = payload.data;
  const now = Math.floor(nowMs / 1_000);
  if (exp - iat !== CHALLENGE_LIFETIME_SECONDS || iat > now + CLOCK_SKEW_SECONDS || now >= exp) return null;
  return config;
}
