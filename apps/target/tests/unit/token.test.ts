import { createCipheriv, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ChallengeConfig } from '../../src/server/challenge/config';
import {
  CHALLENGE_LIFETIME_SECONDS,
  MAX_CHALLENGE_URL_CHARS,
  openChallenge,
  sealChallenge,
} from '../../src/server/challenge/token';

const key = randomBytes(32);
const NOW = Date.UTC(2026, 10, 27, 12, 0, 0);
const DAY_MS = CHALLENGE_LIFETIME_SECONDS * 1_000;

/** The longest serialized settings the schema allows. */
const config: ChallengeConfig = {
  goldDiscountBps: 2_000,
  bulkThresholdCents: 40_000,
  bulkDiscountBps: 1_500,
  weekendGoldBonusBps: 1_000,
  internationalSurchargeCents: 2_500,
  internationalExcludesDiscounts: false,
  discountCapBps: 4_000,
};

const bytesOf = (token: string) => Buffer.from(token, 'base64url');

/** Seals arbitrary text with the real key, to test the checks that run after authentication. */
function forge(text: string, aad = 'rulezero:legacymart:challenge:v1', version = 1, tagBytes = 16): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: tagBytes });
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from([version]), iv, body, cipher.getAuthTag()]).toString('base64url');
}

const packed = [2_000, 40_000, 1_500, 1_000, 2_500, false, 4_000];

const payload = (override: Record<string, unknown> = {}) => {
  const issued = NOW / 1_000;
  return JSON.stringify({
    v: 1,
    n: 'A'.repeat(22),
    i: issued,
    e: issued + CHALLENGE_LIFETIME_SECONDS,
    c: packed,
    ...override,
  });
};

describe('challenge token', () => {
  it('opens to the sealed settings and expires after exactly 24 hours', () => {
    const { token, expiresAtMs } = sealChallenge(config, key, NOW);
    expect(openChallenge(token, key, NOW)).toEqual(config);
    expect(expiresAtMs).toBe(NOW + DAY_MS);
    expect(openChallenge(token, key, NOW + DAY_MS - 1_000)).toEqual(config);
    expect(openChallenge(token, key, NOW + DAY_MS)).toBeNull();
    expect(openChallenge(token, key, NOW + DAY_MS * 30)).toBeNull();
  });

  it('allows small clock differences but not tokens from the future', () => {
    const { token } = sealChallenge(config, key, NOW);
    expect(openChallenge(token, key, NOW - 60_000)).toEqual(config);
    expect(openChallenge(token, key, NOW - 61_000)).toBeNull();
  });

  it('is versioned, with a fresh IV and nonce for identical settings', () => {
    const first = sealChallenge(config, key, NOW).token;
    const second = sealChallenge(config, key, NOW).token;
    expect(bytesOf(first)[0]).toBe(1);
    expect(first).not.toBe(second);
    expect(bytesOf(first).subarray(1, 13)).not.toEqual(bytesOf(second).subarray(1, 13));
  });

  it('keeps the settings unreadable and the URL within 512 characters', () => {
    const { token } = sealChallenge(config, key, NOW);
    const raw = bytesOf(token).toString('latin1');
    for (const text of ['"c":', '"v":', '40000', 'false']) expect(raw).not.toContain(text);
    const longestOrigin = `https://${'a'.repeat(60)}.vercel.app`;
    expect(`${longestOrigin}/challenge/${token}`.length).toBeLessThanOrEqual(MAX_CHALLENGE_URL_CHARS);
  });

  it('rejects a change to any single byte', () => {
    const { token } = sealChallenge(config, key, NOW);
    const original = bytesOf(token);
    for (let index = 0; index < original.length; index += 1) {
      const changed = Buffer.from(original);
      changed[index] = (changed[index] ?? 0) ^ 0x01;
      expect(openChallenge(changed.toString('base64url'), key, NOW), `byte ${index}`).toBeNull();
    }
  });

  it('rejects every other spelling of the last character', () => {
    const { token } = sealChallenge(config, key, NOW);
    for (const character of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_') {
      if (token.endsWith(character)) continue;
      expect(openChallenge(token.slice(0, -1) + character, key, NOW)).toBeNull();
    }
  });

  it('rejects truncation, extension, other keys and malformed text', () => {
    const { token } = sealChallenge(config, key, NOW);
    for (const bad of [
      '',
      'a',
      'not a token',
      token.slice(0, -2),
      token.slice(2),
      `${token}AA`,
      `${token}=`,
      `${token}.`,
      bytesOf(token).subarray(0, 29).toString('base64url'),
      'A'.repeat(401),
    ]) {
      expect(openChallenge(bad, key, NOW)).toBeNull();
    }
    expect(openChallenge(token, randomBytes(32), NOW)).toBeNull();
  });

  it('accepts the documented format (control for the forged cases)', () => {
    expect(openChallenge(forge(payload()), key, NOW)).toEqual(config);
  });

  it.each([
    ['another purpose', forge(payload(), 'rulezero:other:v1')],
    ['another version byte', forge(payload(), 'rulezero:legacymart:challenge:v1', 2)],
    ['a shortened tag', forge(payload(), 'rulezero:legacymart:challenge:v1', 1, 8)],
    ['another payload version', forge(payload({ v: 2 }))],
    ['a longer lifetime', forge(payload({ e: NOW / 1_000 + CHALLENGE_LIFETIME_SECONDS * 2 }))],
    ['out of range settings', forge(payload({ c: [9_000, ...packed.slice(1)] }))],
    ['a missing setting', forge(payload({ c: packed.slice(1) }))],
    ['an extra setting', forge(payload({ c: [...packed, 1] }))],
    ['an extra field', forge(payload({ extra: true }))],
    ['a missing nonce', forge(payload({ n: undefined }))],
    ['text that is not JSON', forge('hello')],
  ])('rejects an authentic token with %s', (_label, token) => {
    expect(openChallenge(token, key, NOW)).toBeNull();
  });
});
