// The anonymous owner capability (docs/06, docs/08): a random owner ID in a signed, expiring,
// HttpOnly cookie. There is no account and no server-side session record. Storage holds only a
// keyed hash of the owner ID. A cookie that does not verify is treated exactly like no cookie.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SESSION_LIFETIME_SECONDS = 24 * 60 * 60;
const OWNER_BYTES = 32;
const TOKEN = /^v1\.([A-Za-z0-9_-]{43})\.([1-9]\d{9})\.([A-Za-z0-9_-]{43})$/;
/** Tolerated clock difference between instances. */
const SKEW_SECONDS = 60;

export interface SessionConfig {
  readonly key: Buffer;
  /** False only for the HTTP localhost development origin. */
  readonly secure: boolean;
}

export const sessionConfig = (env: { SESSION_SIGNING_SECRET: string; APP_ORIGIN: string }): SessionConfig => ({
  key: Buffer.from(env.SESSION_SIGNING_SECRET, 'base64'),
  secure: env.APP_ORIGIN.startsWith('https:'),
});

/** `__Host-` makes the browser require Secure, `Path=/` and no Domain. */
export const cookieName = (config: SessionConfig): string => (config.secure ? '__Host-rz_session' : 'rz_session');

/** Separate purposes of one key never produce the same value. */
export const keyedHash = (key: Buffer, purpose: string, value: string): string =>
  createHmac('sha256', key).update(`rz:${purpose}|${value}`, 'utf8').digest('hex');

const signature = (key: Buffer, owner: string, expires: number): string =>
  createHmac('sha256', key).update(`rz:session|v1|${owner}|${expires}`, 'utf8').digest('base64url');

export const newOwnerId = (): string => randomBytes(OWNER_BYTES).toString('base64url');

export function sealSession(config: SessionConfig, owner: string, nowMs: number): string {
  const expires = Math.floor(nowMs / 1000) + SESSION_LIFETIME_SECONDS;
  return `v1.${owner}.${expires}.${signature(config.key, owner, expires)}`;
}

/** The owner ID, or null for anything missing, malformed, altered or expired. */
export function openSession(config: SessionConfig, cookieHeader: string | null, nowMs: number): string | null {
  if (cookieHeader === null || cookieHeader.length > 4_096) return null;
  const prefix = `${cookieName(config)}=`;
  const found = cookieHeader
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  const match = found ? TOKEN.exec(found.slice(prefix.length)) : null;
  if (!match) return null;
  const [, owner = '', expiresText = '', mac = ''] = match;
  const expires = Number(expiresText);
  const expected = Buffer.from(signature(config.key, owner, expires));
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const now = Math.floor(nowMs / 1000);
  if (expires <= now || expires > now + SESSION_LIFETIME_SECONDS + SKEW_SECONDS) return null;
  return owner;
}

export function sessionCookie(config: SessionConfig, token: string): string {
  const attributes = `Path=/; Max-Age=${SESSION_LIFETIME_SECONDS}; HttpOnly; SameSite=Strict`;
  return `${cookieName(config)}=${token}; ${attributes}${config.secure ? '; Secure' : ''}`;
}
