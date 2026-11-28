// Random challenges and the hand-off configuration of section 18A.
import { describe, expect, it } from 'vitest';
import { challengeConfigSchema, CONFIG_FIELDS } from '../../src/server/challenge/config';
import { handleCreateRandomChallenge } from '../../src/server/challenge/http';
import { redundantRules } from '../../src/server/challenge/oracle';
import { randomChallengeConfig } from '../../src/server/challenge/random';
import { openChallenge } from '../../src/server/challenge/token';
import { parseHandoffOrigin } from '../../src/server/env';

const key = Buffer.alloc(32, 9);
const env = { TARGET_PUBLIC_ORIGIN: 'http://localhost:3001', TARGET_CHALLENGE_KEY: key.toString('base64') };
const post = (body: string, type = 'application/json') =>
  new Request('http://localhost:3001/api/challenges/random', {
    method: 'POST',
    headers: { 'content-type': type },
    body,
  });

describe('random settings', () => {
  it('are always valid, with every active rule observable and at least two discounts', () => {
    const seen = new Set<string>();
    for (let index = 0; index < 12; index += 1) {
      const config = randomChallengeConfig();
      expect(challengeConfigSchema.safeParse(config).success).toBe(true);
      expect(redundantRules(config)).toEqual([]);
      const discounts = [config.goldDiscountBps, config.bulkDiscountBps, config.weekendGoldBonusBps];
      expect(discounts.filter((value) => value > 0).length).toBeGreaterThanOrEqual(2);
      seen.add(JSON.stringify(config));
    }
    expect(seen.size).toBeGreaterThan(9);
  }, 30_000);

  it('give up rather than return unusable settings', () => {
    expect(() => randomChallengeConfig((min) => min)).toThrow('no usable random settings');
  });
});

describe('random challenge endpoint', () => {
  it('returns only the opaque link and its expiry', async () => {
    const now = Date.parse('2026-11-28T10:00:00Z');
    const response = await handleCreateRandomChallenge(post('{}'), env, now);
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const text = await response.text();
    const body = JSON.parse(text) as { challengeUrl: string; expiresAt: string };
    expect(Object.keys(body).sort()).toEqual(['challengeUrl', 'expiresAt']);
    for (const name of [...CONFIG_FIELDS, 'notes', 'seed', 'Preset']) expect(text).not.toContain(name);
    const token = body.challengeUrl.replace('http://localhost:3001/challenge/', '');
    expect(openChallenge(token, key, now)).not.toBeNull();
    expect(body.expiresAt).toBe('2026-11-29T10:00:00.000Z');
  });

  it.each([
    ['chosen settings', '{"goldDiscountBps":1000}', 'application/json'],
    ['a seed', '{"seed":"1"}', 'application/json'],
    ['no JSON', 'x', 'application/json'],
    ['another content type', '{}', 'text/plain'],
  ])('rejects %s', async (_label, body, type) => {
    expect((await handleCreateRandomChallenge(post(body, type), env, 0)).status).toBe(400);
  });

  it('is unavailable without the target configuration', async () => {
    expect((await handleCreateRandomChallenge(post('{}'), {}, 0)).status).toBe(503);
  });
});

describe('hand-off origin', () => {
  it('is absent unless one exact origin is configured', () => {
    expect(parseHandoffOrigin({})).toBeNull();
    for (const value of ['*', 'https://a.example/', 'https://a.example/path', 'http://a.example', 'a.example']) {
      expect(parseHandoffOrigin({ RULEZERO_PUBLIC_ORIGIN: value }), value).toBeNull();
    }
    expect(parseHandoffOrigin({ RULEZERO_PUBLIC_ORIGIN: 'https://a.example' })).toBe('https://a.example');
    expect(parseHandoffOrigin({ RULEZERO_PUBLIC_ORIGIN: 'http://localhost:3000' })).toBe('http://localhost:3000');
    expect(parseHandoffOrigin({ RULEZERO_PUBLIC_ORIGIN: 'http://localhost:3000', VERCEL_ENV: 'production' })).toBeNull();
  });
});
