// The run state machine, the endings and limitations, and the Phase 5 hand-off message check.
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { parseChallengeHandoff } from '../../src/shared/challenge-handoff';
import { finalLimitations } from '../../src/server/application/endings';
import { createEventRecorder } from '../../src/server/application/run-events';
import { RUN_STATUSES } from '../../src/server/domain/run/events';
import { canTransition, isTerminalStatus } from '../../src/server/domain/run/state';
import { requestRandomChallenge } from '../../src/server/infrastructure/challenge/client';

describe('run state machine', () => {
  it('follows docs/06 and never leaves a terminal state', () => {
    expect(canTransition('QUEUED', 'DISCOVERING')).toBe(true);
    expect(canTransition('QUEUED', 'CANCELLED')).toBe(true);
    expect(canTransition('CHALLENGING', 'INFERRING')).toBe(true);
    expect(canTransition('COLLECTING', 'VERIFYING')).toBe(true);
    expect(canTransition('VERIFYING', 'COMPLETE')).toBe(true);
    for (const status of RUN_STATUSES) {
      if (status !== 'VERIFYING') expect(canTransition(status, 'COMPLETE'), status).toBe(false);
      if (isTerminalStatus(status)) {
        for (const next of RUN_STATUSES) expect(canTransition(status, next), `${status}>${next}`).toBe(false);
      }
    }
    for (const status of ['COLLECTING', 'INFERRING', 'VERIFYING', 'COMPLETE'] as const) {
      expect(canTransition('QUEUED', status)).toBe(false);
    }
  });
});

describe('limitations', () => {
  const summary = {
    attempted: 30,
    valid: 30,
    passed: 20,
    failed: 10,
    targetErrors: 0,
    accuracy: 2 / 3,
    maeCents: 1,
    maxErrorCents: 2,
    coverage: { categoryCombinations: 8, minAmountCents: 100, maxAmountCents: 200 },
    sufficientEvidence: true,
  };

  it('says when nothing was verified, evidence is short or the match is low', () => {
    expect(finalLimitations(null, null).join(' ')).toContain('No independent verification');
    expect(finalLimitations('A statement.', summary).join(' ')).toContain('Low match');
    const short = { ...summary, valid: 5, passed: 5, failed: 0, accuracy: 1, sufficientEvidence: false };
    expect(finalLimitations(null, short).join(' ')).toContain('insufficient');
    expect(finalLimitations(null, { ...summary, accuracy: 1 }).join(' ')).not.toContain('Low match');
  });
});

describe('event log size', () => {
  it('stops adding ordinary events at the byte limit but keeps the ending', () => {
    const events = createEventRecorder({ runId: randomUUID(), now: () => 0, byteLimit: 90_000 });
    for (let index = 0; index < 200; index += 1) {
      events.emit('warning', { code: 'X', message: 'y'.repeat(240) });
    }
    const kept = events.events().length;
    expect(kept).toBeLessThan(200);
    expect(events.dropped).toBe(200 - kept);
    events.emit('run_ended', { status: 'PARTIAL', errorCode: null });
    expect(events.events().at(-1)?.type).toBe('run_ended');
  });
});

describe('hand-off message', () => {
  const targetOrigin = 'https://target.example';
  const openedWindow = {};
  const data = {
    type: 'legacymart.challenge',
    version: 1,
    challengeUrl: `${targetOrigin}/challenge/abc`,
    expiresAt: '2026-11-29T10:00:00.000Z',
  };
  const parse = (patch: Partial<{ origin: string; source: unknown; data: unknown }> = {}) =>
    parseChallengeHandoff(
      { origin: targetOrigin, source: openedWindow, data, ...patch },
      { targetOrigin, openedWindow },
    );

  it('accepts only the link from the exact origin and the opened window', () => {
    expect(parse()).toEqual({ challengeUrl: data.challengeUrl, expiresAt: data.expiresAt });
    expect(parse({ origin: 'https://target.example.attacker.test' })).toBeNull();
    expect(parse({ source: {} })).toBeNull();
    expect(
      parseChallengeHandoff({ origin: targetOrigin, source: null, data }, { targetOrigin, openedWindow: null }),
    ).toBeNull();
    for (const bad of [
      null,
      'text',
      { ...data, type: 'other' },
      { ...data, version: 2 },
      { ...data, goldDiscountBps: 1 },
      { ...data, notes: [] },
      { ...data, challengeUrl: 'https://attacker.test/challenge/abc' },
      { ...data, challengeUrl: `${targetOrigin}/editor` },
    ]) {
      expect(parse({ data: bad }), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('random challenge client', () => {
  const target = { origin: 'https://target.example', hosted: true };
  const good = { challengeUrl: 'https://target.example/challenge/abc', expiresAt: '2026-11-29T10:00:00.000Z' };
  const answering = (body: unknown, status = 201) =>
    vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

  it('asks the one configured endpoint, follows no redirect and returns only the link', async () => {
    const fetchImpl = answering(good);
    expect(await requestRandomChallenge(target, fetchImpl)).toEqual(good);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('https://target.example/api/challenges/random');
    expect(init).toMatchObject({ method: 'POST', body: '{}', redirect: 'error' });
  });

  it.each([
    ['another origin', { ...good, challengeUrl: 'https://attacker.test/challenge/abc' }, 201],
    ['a non-challenge path', { ...good, challengeUrl: 'https://target.example/editor' }, 201],
    ['a query string', { ...good, challengeUrl: `${good.challengeUrl}?a=1` }, 201],
    ['extra fields such as settings', { ...good, notes: ['x'] }, 201],
    ['an oversized reply', { ...good, pad: 'x'.repeat(3_000) }, 201],
    ['an error status', good, 500],
  ])('refuses %s', async (_label, body, status) => {
    expect(await requestRandomChallenge(target, answering(body, status))).toBeNull();
  });

  it('refuses a failed request', async () => {
    expect(await requestRandomChallenge(target, () => Promise.reject(new Error('down')))).toBeNull();
  });
});
