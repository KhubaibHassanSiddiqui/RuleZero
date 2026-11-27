// The target's HTTP boundary with real Request and Response objects.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { challengeAvailability, handleCalculate, handleCreateChallenge } from '../../src/server/challenge/http';
import { PRESETS } from '../../src/server/challenge/presets';
import { quoteInputSchema } from '../../src/server/challenge/quote-input';
import { CHALLENGE_LIFETIME_SECONDS } from '../../src/server/challenge/token';

const env = {
  TARGET_PUBLIC_ORIGIN: 'http://localhost:3001',
  TARGET_CHALLENGE_KEY: randomBytes(32).toString('base64'),
};
const NOW = Date.UTC(2026, 10, 27, 12, 0, 0);
const settings = PRESETS[0]?.config;
const order = { amountCents: 20_000, membership: 'gold', region: 'domestic', weekend: true };

const post = (body: string, contentType = 'application/json') =>
  new Request('http://localhost:3001/api', { method: 'POST', headers: { 'content-type': contentType }, body });

const logged: string[] = [];
const spies: MockInstance[] = [];

beforeEach(() => {
  logged.length = 0;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    spies.push(
      vi.spyOn(console, method).mockImplementation((...values: unknown[]) => {
        logged.push(values.map(String).join(' '));
      }),
    );
  }
});

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

interface Created {
  challengeUrl: string;
  expiresAt: string;
  notes: string[];
}

async function create(): Promise<{ created: Created; token: string }> {
  const response = await handleCreateChallenge(post(JSON.stringify(settings)), env, NOW);
  expect(response.status).toBe(201);
  const created = (await response.json()) as Created;
  return { created, token: created.challengeUrl.split('/challenge/')[1] ?? '' };
}

interface ErrorBody {
  error: { code: string; message: string; retryable: boolean; requestId: string; fields?: string[] };
}

async function readError(response: Response, status: number): Promise<ErrorBody['error']> {
  expect(response.status).toBe(status);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body = (await response.json()) as ErrorBody;
  expect(Object.keys(body)).toEqual(['error']);
  return body.error;
}

describe('create challenge', () => {
  it('returns only the link, expiry and notes', async () => {
    const { created } = await create();
    expect(Object.keys(created).sort()).toEqual(['challengeUrl', 'expiresAt', 'notes']);
    expect(created.challengeUrl).toMatch(/^http:\/\/localhost:3001\/challenge\/[A-Za-z0-9_-]+$/);
    expect(created.challengeUrl.length).toBeLessThanOrEqual(512);
    expect(created.expiresAt).toBe(new Date(NOW + CHALLENGE_LIFETIME_SECONDS * 1_000).toISOString());
    expect(JSON.stringify(created)).not.toMatch(/bps|cents|threshold/i);
  });

  it('makes a new challenge for every request', async () => {
    expect((await create()).token).not.toBe((await create()).token);
  });

  it.each([
    ['goldDiscountBps', 2_100],
    ['goldDiscountBps', -100],
    ['goldDiscountBps', 150],
    ['goldDiscountBps', '1000'],
    ['goldDiscountBps', null],
    ['bulkThresholdCents', 4_900],
    ['bulkThresholdCents', 40_100],
    ['bulkDiscountBps', 1_600],
    ['weekendGoldBonusBps', 1_100],
    ['internationalSurchargeCents', 2_600],
    ['internationalExcludesDiscounts', 'on'],
    ['discountCapBps', 400],
    ['discountCapBps', 4_100],
    ['discountCapBps', 0],
  ])('rejects %s = %j and names the field only', async (field, value) => {
    const response = await handleCreateChallenge(post(JSON.stringify({ ...settings, [field]: value })), env, NOW);
    expect(await readError(response, 400)).toMatchObject({ code: 'INVALID_INPUT', fields: [field] });
  });

  it.each([
    ['an unknown key', JSON.stringify({ ...settings, secretProbe: 1 }), 'application/json'],
    ['malformed JSON', '{"goldDiscountBps":', 'application/json'],
    ['an empty body', '', 'application/json'],
    ['an array', '[]', 'application/json'],
    ['an oversized body', `${JSON.stringify(settings)}${' '.repeat(2_000)}`, 'application/json'],
    ['a form content type', JSON.stringify(settings), 'text/plain'],
  ])('rejects %s without echoing it', async (_label, body, contentType) => {
    const response = await handleCreateChallenge(post(body, contentType), env, NOW);
    const error = await readError(response, 400);
    expect(JSON.stringify(error)).not.toContain('secretProbe');
  });

  it('is unavailable without a valid target key, logging variable names only', async () => {
    const response = await handleCreateChallenge(
      post(JSON.stringify(settings)),
      { ...env, TARGET_CHALLENGE_KEY: 'short' },
      NOW,
    );
    expect((await readError(response, 503)).code).toBe('NOT_READY');
    expect(logged.join('\n')).toContain('TARGET_CHALLENGE_KEY');
    expect(logged.join('\n')).not.toContain('short');
  });
});

describe('calculate', () => {
  it('returns integer cents and gives the same price twice', async () => {
    const { token } = await create();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await handleCalculate(post(JSON.stringify(order)), token, env, NOW);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({ finalPriceCents: 16_000 });
    }
  });

  it('answers tampered, expired, foreign and nonsense tokens identically', async () => {
    const { token } = await create();
    const flipped = `${token.slice(0, 20)}${token[20] === 'A' ? 'B' : 'A'}${token.slice(21)}`;
    const attempts: [string, typeof env, number][] = [
      [flipped, env, NOW],
      [token, env, NOW + CHALLENGE_LIFETIME_SECONDS * 1_000],
      [token, { ...env, TARGET_CHALLENGE_KEY: randomBytes(32).toString('base64') }, NOW],
      ['nonsense', env, NOW],
      ['A'.repeat(5_000), env, NOW],
    ];
    const answers = new Set<string>();
    for (const [candidate, candidateEnv, now] of attempts) {
      const error = await readError(
        await handleCalculate(post(JSON.stringify(order)), candidate, candidateEnv, now),
        404,
      );
      answers.add(`${error.code}|${error.message}`);
      expect(challengeAvailability(candidate, candidateEnv, now)).toBe('missing');
    }
    expect([...answers]).toEqual(['NOT_FOUND|This challenge is not available.']);
    expect(challengeAvailability(token, env, NOW)).toBe('open');
  });

  it.each([
    { ...order, amountCents: 0 },
    { ...order, amountCents: 150 },
    { ...order, amountCents: 50_100 },
    { ...order, amountCents: '20000' },
    { ...order, membership: 'silver' },
    { ...order, region: 'moon' },
    { ...order, weekend: 'false' },
    { ...order, coupon: 'x' },
    { amountCents: 100, membership: 'gold', region: 'domestic' },
    null,
  ])('rejects %j', async (input) => {
    const { token } = await create();
    const response = await handleCalculate(post(JSON.stringify(input)), token, env, NOW);
    expect(await readError(response, 400)).not.toHaveProperty('fields');
  });

  it('never logs a token, a setting or a request body', async () => {
    const { token } = await create();
    await handleCalculate(post(JSON.stringify(order)), token, env, NOW);
    await handleCalculate(post('{'), token, env, NOW);
    await handleCalculate(post(JSON.stringify(order)), 'tampered-token', env, NOW);
    await handleCreateChallenge(post('{'), env, NOW);
    expect(logged).toEqual([]);
  });
});

describe('quote input contract parity', () => {
  const schema = JSON.parse(
    readFileSync(new URL('../../../../contracts/experiment-input.schema.json', import.meta.url), 'utf8'),
  ) as object;
  const validate = new Ajv2020({ strict: false }).compile(schema);

  it('agrees with the published schema on valid and invalid inputs', () => {
    const samples: unknown[] = [order, null, {}, [], { ...order, extra: 1 }];
    for (const amountCents of [0, 99, 100, 150, 200, 50_000, 50_100, 100.5, '100', -100]) {
      samples.push({ ...order, amountCents });
    }
    for (const membership of ['standard', 'gold', 'GOLD', '', 1]) samples.push({ ...order, membership });
    for (const region of ['domestic', 'international', 'eu', null]) samples.push({ ...order, region });
    for (const weekend of [true, false, 'true', 0]) samples.push({ ...order, weekend });
    for (const key of Object.keys(order)) {
      samples.push(Object.fromEntries(Object.entries(order).filter(([name]) => name !== key)));
    }
    for (const sample of samples) {
      expect(quoteInputSchema.safeParse(sample).success, JSON.stringify(sample)).toBe(validate(sample));
    }
  });
});
