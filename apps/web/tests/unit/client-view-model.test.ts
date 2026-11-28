// What the workspace derives from persisted data: the stage rail, the timeline, models, evidence,
// elapsed time and the verification verdict. Events are checked against the contract schema first.
import { describe, expect, it } from 'vitest';
import {
  adversarialObservationIds,
  buildRail,
  buildTimeline,
  candidatesOf,
  elapsedMs,
  evidenceRows,
  matchesFilter,
  pageOf,
  sortRows,
  verdictOf,
  type EvidenceRow,
} from '../../src/client/run/view-model';
import { comparisonRows } from '../../src/client/ui/run/compare';
import { runEventSchema, type RunEvent, type RunStatus } from '../../src/shared/contract/events';
import type { RunSnapshot } from '../../src/shared/contract/snapshot';
import type { VerificationSummary } from '../../src/shared/contract/verification-summary';

const RUN = '00000000-0000-4000-8000-000000000001';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (second: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();

type Draft = { type: string; payload: unknown };
const events = (...drafts: Draft[]): RunEvent[] =>
  drafts.map((draft, index) => runEventSchema.parse({ runId: RUN, seq: index + 1, timestamp: at(index), ...draft }));

const stage = (status: RunStatus, round = 0): Draft => ({ type: 'stage_changed', payload: { status, round } });
const decision = (role: string, correlation: number): Draft => ({
  type: 'agent_decision',
  payload: { role, action: 'propose_batch', summary: `${role} step`, correlationId: id(correlation), modelAlias: 'claude-haiku' },
});
const observation = (n: number, phase = 'TRAIN', cents: number | null = n * 100) => ({
  id: id(100 + n),
  phase,
  input: { amountCents: n * 100, membership: 'standard', region: 'domestic', weekend: false },
  durationMs: 10 + n,
  timestamp: at(n),
  ...(cents === null
    ? { status: 'ERROR', actualCents: null, errorCode: 'TARGET_TIMEOUT' }
    : { status: 'OK', actualCents: cents, errorCode: null }),
});
const result = (n: number, correlation: number | null, phase = 'TRAIN', cents?: number | null): Draft => ({
  type: 'experiment_result',
  payload: {
    observation: observation(n, phase, cents === undefined ? n * 100 : cents),
    correlationId: correlation === null ? null : id(correlation),
  },
});
const model = (bps: number) => ({
  schemaVersion: 1,
  discountRules: [{ id: 'a', when: [], discountBps: bps }],
  surchargeRules: [],
  discountCapBps: null,
});
const scored = (candidate: number, bps: number, matches: number, valid: number, residual = 0): Draft => ({
  type: 'candidate_scored',
  payload: {
    candidateId: id(candidate),
    model: model(bps),
    matches,
    valid,
    totalResidualCents: residual,
    complexity: 1,
    evidenceIds: [id(101)],
  },
});
const counterexample = (candidate: number, n: number): Draft => ({
  type: 'counterexample',
  payload: { candidateId: id(candidate), observationId: id(100 + n), predictedCents: 90, actualCents: 100 },
});

const snapshot = (status: RunStatus, patch: Partial<RunSnapshot> = {}): RunSnapshot => ({
  runId: RUN,
  targetUrl: 'http://localhost:3001/challenge/[redacted]',
  mode: 'ui',
  status,
  round: 0,
  latestSeq: 0,
  createdAt: at(0),
  updatedAt: at(0),
  endedAt: null,
  cancelRequested: false,
  targetAttempts: 0,
  validTrainingObservations: 0,
  candidateCount: 0,
  counterexampleCount: 0,
  usage: { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, costMicrousd: null, costSource: 'unknown' },
  frozenModel: null,
  modelHash: null,
  verification: null,
  manualRemaining: 5,
  limitations: [],
  errorCode: null,
  ...patch,
});

describe('stage rail', () => {
  const trace = events(
    stage('DISCOVERING'),
    stage('COLLECTING'),
    stage('INFERRING', 1),
    stage('CHALLENGING', 1),
    stage('COLLECTING', 1),
    stage('INFERRING', 2),
  );

  it('shows only what was entered, with rounds and revisits, and no progress share', () => {
    const rail = buildRail(snapshot('INFERRING'), trace);
    expect(rail.map((entry) => [entry.label, entry.state, entry.visits])).toEqual([
      ['Discover', 'completed', 1],
      ['Experiment', 'completed', 2],
      ['Infer', 'active', 2],
      ['Challenge', 'completed', 1],
      ['Verify', 'unstarted', 0],
    ]);
    expect(rail[2]?.rounds).toEqual([1, 2]);
    expect(JSON.stringify(rail)).not.toMatch(/percent|progress/i);
  });

  it('takes the active stage from the snapshot even before its event arrives', () => {
    expect(buildRail(snapshot('VERIFYING'), trace).at(-1)).toMatchObject({ state: 'active', visits: 0 });
    expect(buildRail(snapshot('QUEUED'), []).every((entry) => entry.state === 'unstarted')).toBe(true);
  });

  it('marks where a run that did not complete ended, and leaves the rest unstarted', () => {
    const rail = buildRail(snapshot('CANCELLED'), [...trace, ...events(stage('CANCELLED', 2))]);
    expect(rail.map((entry) => entry.state)).toEqual(['completed', 'completed', 'stopped', 'completed', 'unstarted']);
    expect(buildRail(snapshot('COMPLETE'), trace).some((entry) => entry.state === 'stopped')).toBe(false);
    // Cancelled while queued: nothing ran.
    expect(buildRail(snapshot('CANCELLED'), events(stage('CANCELLED'))).every((e) => e.state === 'unstarted')).toBe(true);
  });
});

describe('timeline and probes', () => {
  const trace = events(
    { type: 'run_started', payload: { mode: 'ui' } },
    decision('experiment', 1),
    result(1, 1),
    result(2, 1),
    { type: 'usage_updated', payload: { calls: 1, inputTokens: 1, outputTokens: 1, totalTokens: 2, costMicrousd: null, costSource: 'unknown' } },
    decision('adversarial', 2),
    result(3, 2),
    stage('VERIFYING', 1),
    result(4, null, 'HOLDOUT'),
    {
      type: 'verification_progress',
      payload: {
        summary: {
          attempted: 1, valid: 1, passed: 1, failed: 0, targetErrors: 0, accuracy: 1, maeCents: 0, maxErrorCents: 0,
          coverage: { categoryCombinations: 1, minAmountCents: 400, maxAmountCents: 400 }, sufficientEvidence: false,
        },
      },
    },
    result(5, null, 'HOLDOUT', null),
  );

  it('orders by seq, groups results under their decision and hides none', () => {
    const entries = buildTimeline([...trace].reverse());
    expect(entries.map((entry) => entry.seq)).toEqual([...entries.map((entry) => entry.seq)].sort((a, b) => a - b));
    const grouped = entries.flatMap((entry) => (entry.kind === 'event' ? [] : [entry.results.length]));
    expect(grouped).toEqual([2, 1, 2]);
    expect(entries.some((entry) => entry.kind === 'event' && entry.event.type === 'usage_updated')).toBe(false);
  });

  it('names adversarial probes only through the correlation ID of an adversarial decision', () => {
    expect([...adversarialObservationIds(trace)]).toEqual([id(103)]);
  });

  it('measures elapsed time from run_started, not from creation', () => {
    const created = snapshot('DISCOVERING', { createdAt: '2025-12-31T23:00:00.000Z' });
    expect(elapsedMs(created, trace, Date.parse(at(30)))).toBe(30_000);
    expect(elapsedMs(snapshot('QUEUED'), [], Date.parse(at(30)))).toBeNull();
    const ended = [...trace, ...events({ type: 'run_ended', payload: { status: 'PARTIAL', errorCode: null } })];
    expect(elapsedMs(snapshot('PARTIAL'), ended, Date.parse(at(900)))).toBe(0);
    expect(elapsedMs(snapshot('PARTIAL'), trace, Date.parse(at(900)))).toBeNull();
    expect(elapsedMs(created, trace, Date.parse('2025-01-01'))).toBe(0);
  });
});

describe('candidates', () => {
  it('marks the highest fit only among the latest scoring, and a newcomer without claiming a revision', () => {
    const found = candidatesOf(
      events(stage('INFERRING', 1), scored(1, 1_000, 5, 5), counterexample(1, 2), stage('INFERRING', 2), scored(2, 2_000, 6, 7, 5), scored(1, 1_000, 4, 7, 30)),
      null,
    );
    expect(found.map((c) => [c.name, c.round, c.highestFit, c.afterCounterexample])).toEqual([
      ['Model A', 1, false, false],
      ['Model B', 2, true, true],
    ]);
    expect(found[0]?.counterexamples).toHaveLength(1);
    expect(found.every((c) => c.revisedFrom.length === 0 && c.revisionOf.length === 0)).toBe(true);
    expect(found[0]?.limitations).toBeNull();
  });

  it('does not rank by a score from an earlier scoring that rests on less evidence', () => {
    const found = candidatesOf(events(scored(1, 1_000, 9, 9), stage('INFERRING', 2), scored(2, 2_000, 3, 12)), null);
    expect(found.map((c) => c.highestFit)).toEqual([false, true]);
  });

  it('marks a frozen model by exact equality', () => {
    const found = candidatesOf(
      events(scored(1, 1_000, 1, 1), scored(2, 2_000, 1, 1), { type: 'model_frozen', payload: { modelHash: 'a'.repeat(64), model: model(2_000) } }),
      null,
    );
    expect(found.map((c) => c.frozen)).toEqual([false, true]);
  });
});

describe('evidence', () => {
  const trace = events(
    decision('adversarial', 2),
    result(3, 2),
    result(1, null),
    result(4, null, 'HOLDOUT'),
    result(5, null, 'HOLDOUT', null),
    counterexample(1, 3),
  );
  const rows = evidenceRows(trace, null);

  it('joins counterexamples and probes by ID only', () => {
    expect(rows.map((row) => [row.id, row.adversarial, row.counterexamples.length])).toEqual([
      [id(103), true, 1],
      [id(101), false, 0],
      [id(104), false, 0],
      [id(105), false, 0],
    ]);
    expect(rows[0]?.counterexamples[0]).toMatchObject({ predictedCents: 90, actualCents: 100 });
    // No backend value, no prediction.
    expect(rows[1]?.predictedCents).toBeNull();
    expect(rows[1]?.purpose).toBeNull();
  });

  it.each([
    ['all', 4],
    ['training', 2],
    ['adversarial', 1],
    ['holdout', 2],
    ['manual', 0],
    ['successful', 3],
    ['failed', 1],
    ['counterexample', 1],
  ] as const)('filters %s', (filter, count) => {
    expect(rows.filter((row) => matchesFilter(row, filter))).toHaveLength(count);
  });

  it('adds a comparison made on this page with unknown time and duration', () => {
    const made = [
      {
        input: observation(7).input as never,
        outcome: { ok: true as const, observationId: id(900), actualCents: 700, predictedCents: 710, differenceCents: 10, match: false },
      },
      { input: observation(8).input as never, outcome: { ok: false as const, code: 'TARGET_UNSUPPORTED' } },
    ];
    const manual = evidenceRows(trace, null, made).filter((row) => row.phase === 'MANUAL');
    expect(manual).toHaveLength(1);
    expect(manual[0]).toMatchObject({ durationMs: null, timestamp: null, predictedCents: 710, differenceCents: 10 });
    const listed = comparisonRows(null, made.map((entry) => ({ ...entry, at: 1 })));
    expect(listed.map((row) => [row.actualCents, row.match])).toEqual([
      [700, false],
      [null, null],
    ]);
  });

  it('sorts stably with unknown values last, and pages by 20', () => {
    const unknownFirst: EvidenceRow[] = [{ ...(rows[0] as EvidenceRow), id: 'u', durationMs: null }, ...rows];
    for (const descending of [false, true]) {
      expect(sortRows(unknownFirst, { key: 'duration', descending }).at(-1)?.id).toBe('u');
    }
    expect(sortRows(rows, { key: 'amount', descending: true }).map((row) => row.input.amountCents)).toEqual([500, 400, 300, 100]);
    const many = Array.from({ length: 41 }, (_, index) => index);
    expect(pageOf(many, 0).rows).toHaveLength(20);
    expect(pageOf(many, 9)).toMatchObject({ page: 2, pages: 3, rows: [40] });
    expect(pageOf([], 0)).toMatchObject({ page: 0, pages: 1 });
  });
});

describe('verification verdict', () => {
  const summary = (valid: number, passed: number, attempted = valid): VerificationSummary => ({
    attempted,
    valid,
    passed,
    failed: valid - passed,
    targetErrors: attempted - valid,
    accuracy: valid === 0 ? null : passed / valid,
    maeCents: valid === 0 ? null : 0,
    maxErrorCents: valid === 0 ? null : 0,
    coverage: { categoryCombinations: 0, minAmountCents: null, maxAmountCents: null },
    sufficientEvidence: valid >= 20,
  });

  it('tells apart missing, unknown, insufficient, low and agreeing results', () => {
    expect(verdictOf('QUEUED', null)).toBe('not-started');
    expect(verdictOf('VERIFYING', null)).toBe('in-progress');
    expect(verdictOf('FAILED', null)).toBe('none');
    expect(verdictOf('VERIFYING', summary(30, 30))).toBe('in-progress');
    // Nothing valid is unknown, not 0%.
    expect(verdictOf('PARTIAL', summary(0, 0, 5))).toBe('no-valid');
    expect(verdictOf('PARTIAL', summary(19, 19))).toBe('insufficient');
    // 0% of 30 valid comparisons is a real zero.
    expect(verdictOf('COMPLETE', summary(30, 0))).toBe('low-match');
    expect(verdictOf('COMPLETE', summary(30, 26))).toBe('low-match');
    expect(verdictOf('COMPLETE', summary(30, 27))).toBe('agreed-on-sample');
  });

  it('gives no success verdict merely because a run ended', () => {
    for (const status of ['PARTIAL', 'FAILED', 'CANCELLED'] as const) {
      expect(verdictOf(status, summary(30, 30))).toBe('incomplete-agreement');
    }
  });
});
