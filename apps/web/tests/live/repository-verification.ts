// TEST ONLY, never deployed. Exercises every run-state script, and the ledger's own accounting
// through API admission and finalization, against whatever Redis the runner reaches. It runs
// offline against the emulation, and against Upstash only when the owner starts
// `pnpm test:redis:live`. Isolation: the guard refuses any key outside `rz:verify:<id>:`, and the
// scripts touch only the keys they are passed. Run data is given a 600 s lifetime from the start;
// every key, counters included, gets one at the end. No model or target is contacted.
import { createHash, randomUUID } from 'node:crypto';
import { endingFor } from '../../src/server/application/endings';
import { runEventSchema, type RunEvent } from '../../src/server/domain/run/events';
import { parseRuleModel } from '../../src/server/domain/pricing/rule-model';
import { hashRuleModel } from '../../src/server/domain/pricing/canonical';
import type { AdmitRequest, ContestLimits, RunLease } from '../../src/server/ports/budget';
import type { AppendBatch, CreateRun, Ending, FinalizeRun, RateRule } from '../../src/server/ports/run-repository';
import type { ScriptRunner } from '../../src/server/ports/script-runner';
import { createRunLedger } from '../../src/server/infrastructure/redis/run-ledger';
import { createRunRepository } from '../../src/server/infrastructure/redis/run-repository';
import { VERIFY_PREFIX_ROOT, type Sleep, type VerificationReport } from './ledger-verification';

const LIFETIME_SECONDS = 600;
const SHORT_MS = 1_500;

const READ_FIELD = `return redis.call('HGET', KEYS[1], ARGV[1]) or ''`;
const READ_TTL = `return redis.call('TTL', KEYS[1])`;
const LIST_LENGTH = `return redis.call('LLEN', KEYS[1])`;
const KEY_EXISTS = `return redis.call('EXISTS', KEYS[1])`;
const SET_PAUSED = `redis.call('SET', KEYS[1], '1', 'EX', tonumber(ARGV[1])) return 'OK'`;
const DELETE_KEY = `redis.call('DEL', KEYS[1]) return 'OK'`;
const EXPIRE_ALL = `
for i = 1, #KEYS do redis.call('EXPIRE', KEYS[i], tonumber(ARGV[1])) end
return 'OK'
`;
// State as the Phase 3 deployment left it: counters without target fields, a consumed one-time
// claim without expiry, and a closed run record.
const SEED_PHASE3 = `
redis.call('HSET', KEYS[1], 'calls_total', '16', 'calls_development', '16', 'cost_total', '0', 'cost_development', '0')
redis.call('SET', KEYS[2], '3')
redis.call('SET', KEYS[3], '3|old-run|old-token')
redis.call('HSET', KEYS[4], 'identity', '3|old-run|old-token', 'phase', 'development', 'state', 'CLOSED',
  'env_calls', '12', 'used_calls', '9', 'tokens', '15706', 'env_tokens', '40000', 'env_cost', '0', 'used_cost', '0')
redis.call('EXPIRE', KEYS[4], tonumber(ARGV[1]))
return 'OK'
`;

const ROOMY: ContestLimits = {
  phaseCalls: 1_000,
  globalCalls: 1_000,
  phaseCostMicroUsd: 1_000_000,
  globalCostMicroUsd: 1_000_000,
  requestsPerMinute: 45,
};

const sleepFor: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hex = (value: string) => createHash('sha256').update(value).digest('hex');
const nowIso = () => new Date().toISOString();

const ROOMY_RATE: RateRule = { route: 'create', ownerLimit: 100, globalLimit: 100, windowSeconds: 60 };

const parsedModel = parseRuleModel({ schemaVersion: 1, discountRules: [], surchargeRules: [], discountCapBps: null });
if (!parsedModel.ok) throw new Error('verification model is invalid');
const MODEL = parsedModel.model;
const FREEZE = { model: MODEL, modelHash: hashRuleModel(MODEL) };

const LIMITS = {
  modelCalls: 12,
  reportedTokens: 40_000,
  targetAttempts: 100,
  holdoutAttempts: 30,
  refinementRounds: 3,
  durationMs: 30_000,
  manualComparisons: 5,
};

const warning = (runId: string, seq: number): RunEvent =>
  runEventSchema.parse({ runId, seq, timestamp: nowIso(), type: 'warning', payload: { code: 'CHECK', message: 'check' } });

export async function verifyRunRepository(
  runner: ScriptRunner,
  verificationId: string,
  sleep: Sleep = sleepFor,
): Promise<VerificationReport> {
  const root = `${VERIFY_PREFIX_ROOT}${verificationId}:`;
  const touched = new Set<string>();
  const guarded: ScriptRunner = {
    run(script, keys, args) {
      if (!keys.every((key) => key.startsWith(root))) {
        return Promise.reject(new Error('verification may not touch keys outside its namespace'));
      }
      for (const key of keys) touched.add(key);
      return runner.run(script, keys, args);
    },
  };
  const checks: Record<string, boolean> = {};
  const expiries: boolean[] = [];

  /** Each property gets its own namespace so one cannot satisfy or break another. */
  function space(name: string, limits: Partial<ContestLimits> = {}) {
    const prefix = `${root}api-${name}:`;
    const repository = createRunRepository(guarded, { keyPrefix: prefix, retentionSeconds: LIFETIME_SECONDS });
    const ledger = createRunLedger(guarded, prefix);
    const merged = { ...ROOMY, ...limits };
    const ownerHash = hex(`owner-${name}`);
    const request = (patch: Partial<CreateRun> = {}): CreateRun => ({
      runId: randomUUID(),
      ownerHash,
      idempotencyKey: randomUUID(),
      requestHash: hex('request'),
      targetUrl: 'https://target.invalid/challenge/synthetic',
      nowIso: nowIso(),
      rate: ROOMY_RATE,
      ...patch,
    });
    const queued = async (owner = ownerHash) => {
      const created = request({ ownerHash: owner });
      const result = await repository.create(created);
      if (result.outcome !== 'CREATED') throw new Error(`setup creation refused: ${result.outcome}`);
      return created;
    };
    const admit = (run: CreateRun, patch: Partial<AdmitRequest> = {}, cap = 5_000) =>
      repository.admit(
        {
          runId: run.runId,
          phase: 'development',
          envelope: { calls: 12, tokens: 40_000, costMicroUsd: 0 },
          limits: merged,
          leaseTtlMs: 60_000,
          durationMs: 30_000,
          recordTtlSeconds: LIFETIME_SECONDS,
          oneTime: false,
          ...patch,
        },
        {
          ownerHash: run.ownerHash,
          idempotencyKey: run.idempotencyKey,
          limits: LIMITS,
          targetAttemptCap: cap,
          nowIso: nowIso(),
        },
      );
    const admitted = async (patch: Partial<AdmitRequest> = {}, owner = ownerHash) => {
      const run = await queued(owner);
      const result = await admit(run, patch);
      if (result.outcome !== 'OK') throw new Error(`setup admission refused: ${result.outcome}`);
      return { run, lease: result.lease };
    };
    const batch = (lease: RunLease, expectedRev: number, patch: Partial<AppendBatch> = {}): AppendBatch => ({
      lease,
      expectedRev,
      nowIso: nowIso(),
      events: [],
      attempts: [],
      candidates: [],
      patch: {},
      freeze: null,
      privateCosts: [],
      ...patch,
    });
    const ending = (runId: string, after: number, status: Ending['status'], code: string | null = null) =>
      endingFor(runId, after, 0, status, code, Date.now());
    const finalization = (
      lease: RunLease,
      latestSeq: number,
      status: Ending['status'] = 'PARTIAL',
      owner = ownerHash,
    ): FinalizeRun => ({
      lease,
      ownerHash: owner,
      nowIso: nowIso(),
      firstSeq: latestSeq + 1,
      computed: ending(lease.runId, latestSeq, status),
      cancelled: ending(lease.runId, latestSeq, 'CANCELLED', 'CANCELLED'),
      usage: { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, costMicrousd: null, costSource: 'unknown' },
      verification: null,
      limitations: ['check'],
      report: '{}',
    });
    const reconciliation = (runId: string, latestSeq: number, owner = ownerHash) => ({
      runId,
      ownerHash: owner,
      nowIso: nowIso(),
      firstSeq: latestSeq + 1,
      cancelled: ending(runId, latestSeq, 'CANCELLED', 'INTERRUPTED'),
      partial: ending(runId, latestSeq, 'PARTIAL', 'INTERRUPTED'),
      failed: ending(runId, latestSeq, 'FAILED', 'INTERRUPTED'),
      limitations: ['interrupted'],
    });
    const field = async (key: string, name_: string) => String(await guarded.run(READ_FIELD, [key], [name_]));
    const budget = (name_: string) => field(repository.ledgerKeys.budget, name_);
    const length = async (key: string) => Number(await guarded.run(LIST_LENGTH, [key], []));
    const ttl = async (key: string) => Number(await guarded.run(READ_TTL, [key], []));
    const exists = async (key: string) => Number(await guarded.run(KEY_EXISTS, [key], [])) === 1;
    const bounded = async (...keys: string[]) => {
      for (const key of keys) {
        const left = await ttl(key);
        expiries.push(left > 0 && left <= LIFETIME_SECONDS);
      }
    };
    return {
      repository,
      ledger,
      ownerHash,
      request,
      queued,
      admit,
      admitted,
      batch,
      ending,
      finalization,
      reconciliation,
      field,
      budget,
      length,
      ttl,
      exists,
      bounded,
      limits: merged,
    };
  }

  const count = (results: { outcome: string }[], wanted: string) =>
    results.filter((result) => result.outcome === wanted).length;
  const times = <T>(n: number, work: (index: number) => Promise<T>) => Promise.all(Array.from({ length: n }, (_, i) => work(i)));

  try {
    {
      const s = space('create');
      const same = s.request();
      const results = await times(8, () => s.repository.create({ ...same, runId: randomUUID() }));
      const created = await s.repository.read(
        results.flatMap((result) => (result.outcome === 'REPLAY' ? [result.runId] : []))[0] ?? randomUUID(),
        s.ownerHash,
        null,
      );
      checks['concurrentCreationWithOneKeyMakesOneRun'] =
        count(results, 'CREATED') === 1 &&
        count(results, 'REPLAY') === 7 &&
        new Set(results.flatMap((result) => (result.outcome === 'REPLAY' ? [result.runId] : []))).size === 1 &&
        created.outcome === 'OK' &&
        created.value.status === 'QUEUED';
      checks['aKeyReusedForAnotherRequestConflicts'] =
        (await s.repository.create({ ...same, runId: randomUUID(), requestHash: hex('other') })).outcome === 'CONFLICT';
      const other = hex('another-owner');
      const queue = await times(6, () => s.repository.create(s.request({ ownerHash: other })));
      checks['anOwnerHasOneQueuedRun'] = count(queue, 'CREATED') === 1 && count(queue, 'OWNER_BUSY') === 5;
      const limited: RateRule = { route: 'create', ownerLimit: 1, globalLimit: 3, windowSeconds: 60 };
      const space2 = space('createrate');
      const many = await times(6, (i) => space2.repository.create(space2.request({ ownerHash: hex(`r${i}`), rate: limited })));
      const again = await space2.repository.create(space2.request({ ownerHash: hex('r0'), rate: limited }));
      checks['creationLimitsHoldPerOwnerAndForEveryone'] =
        count(many, 'CREATED') === 3 && count(many, 'RATE_LIMIT') === 3 && again.outcome !== 'CREATED';
      checks['theGenericRateLimitHolds'] =
        (await times(5, () => s.repository.rate(s.ownerHash, { ...limited, route: 'cancel', ownerLimit: 2 }))).filter(
          (outcome) => outcome === 'OK',
        ).length === 2;
      await s.bounded(s.repository.keys.doc(created.outcome === 'OK' ? created.value.runId : ''), s.repository.keys.queue(s.ownerHash));
    }
    {
      const s = space('ownership');
      const run = await s.queued();
      const stranger = hex('stranger');
      const [mine, theirs, missing, events] = [
        await s.repository.read(run.runId, s.ownerHash, null),
        await s.repository.read(run.runId, stranger, null),
        await s.repository.read(randomUUID(), s.ownerHash, null),
        await s.repository.readEvidence(run.runId, stranger, null),
      ];
      const cancel = await s.repository.requestCancel(run.runId, stranger, nowIso(), s.ending(run.runId, 0, 'CANCELLED'));
      checks['readsAndCancelAreOwnerScoped'] =
        mine.outcome === 'OK' &&
        theirs.outcome === 'NOT_FOUND' &&
        missing.outcome === 'NOT_FOUND' &&
        events.outcome === 'NOT_FOUND' &&
        cancel.outcome === 'NOT_FOUND';
      const rule: RateRule = { route: 'read', ownerLimit: 2, globalLimit: 10, windowSeconds: 60 };
      const reads = await times(4, () => s.repository.read(run.runId, s.ownerHash, rule));
      checks['theReadLimitHolds'] = count(reads, 'OK') === 2 && count(reads, 'RATE_LIMIT') === 2;
    }
    {
      const s = space('admit');
      const run = await s.queued();
      const wrongOwner = await s.admit({ ...run, ownerHash: hex('stranger') });
      const noHeadroom = await s.admit(run, {}, 99);
      const untouched = (await s.budget('calls_total')) === '';
      const results = await times(8, () => s.admit(run));
      checks['admissionChecksOwnerAndTargetHeadroomBeforeCharging'] =
        wrongOwner.outcome === 'NOT_FOUND' && noHeadroom.outcome === 'TARGET_CAP' && untouched;
      checks['concurrentExecutionOfOneRunHappensOnce'] =
        count(results, 'OK') === 1 && count(results, 'NOT_QUEUED') === 7 && (await s.budget('calls_total')) === '12';
      const second = await s.queued(hex('second'));
      const busy = await s.admit(second);
      const still = await s.repository.read(second.runId, second.ownerHash, null);
      checks['oneExecutionLeaseAcrossRunsAndBusyStaysQueued'] =
        busy.outcome === 'BUSY' && still.outcome === 'OK' && still.value.status === 'QUEUED';
      await s.bounded(s.repository.keys.doc(run.runId), s.ledger.keys.run(run.runId));
      const capped = space('admitcap', { phaseCalls: 11 });
      checks['apiAdmissionHonoursTheContestCaps'] = (await capped.admit(await capped.queued())).outcome === 'PHASE_CAP';
    }
    {
      const s = space('append');
      const { run, lease } = await s.admitted();
      const first = s.batch(lease, 0, {
        events: [warning(run.runId, 1)],
        patch: { status: 'COLLECTING', round: 0 },
        privateCosts: [{ reservationId: 'call-a', microUsd: 7 }],
      });
      await s.ledger.reserve({
        lease,
        reservationId: 'call-a',
        role: 'discovery',
        requestBytes: 100,
        tokenBound: 1_000,
        costMicroUsd: 0,
        limits: s.limits,
      });
      const applied = await s.repository.append(first);
      const resent = await s.repository.append(first);
      checks['aResentAppendIsAppliedOnce'] =
        applied.outcome === 'OK' && resent.outcome === 'OK' && (await s.length(s.repository.keys.events(run.runId))) === 1;
      checks['privateCostIsKeptWithTheLedgerCalls'] =
        (await s.field(s.ledger.keys.calls(run.runId), 'call-a:gatewayCost')) === '7';
      const oldRev = await s.repository.append(s.batch(lease, 5, { events: [warning(run.runId, 2)] }));
      const gap = await s.repository.append(s.batch(lease, 1, { events: [warning(run.runId, 3)] }));
      const forged = await s.repository.append(
        s.batch({ ...lease, fence: lease.fence - 1 }, 1, { events: [warning(run.runId, 2)] }),
      );
      checks['appendsAreFencedAndOrdered'] =
        oldRev.outcome === 'CONFLICT' && gap.outcome === 'CONFLICT' && forged.outcome === 'LEASE_LOST';
      const frozen = await s.repository.append(s.batch(lease, 1, { freeze: FREEZE }));
      const refrozen = await s.repository.append(s.batch(lease, 2, { freeze: { ...FREEZE, modelHash: hex('changed') } }));
      checks['aModelIsFrozenOnce'] =
        frozen.outcome === 'OK' &&
        refrozen.outcome === 'ALREADY_FROZEN' &&
        (await s.field(s.repository.keys.doc(run.runId), 'modelHash')) === FREEZE.modelHash;
      await s.bounded(s.repository.keys.events(run.runId));
    }
    {
      const s = space('charge');
      const { run, lease } = await s.admitted();
      const caps = { budgetPhase: 'development', runAttempts: 3, globalAttempts: 100 };
      const results = await times(8, () => s.repository.chargeTarget(lease, caps));
      checks['concurrentTargetChargesStopAtTheRunCap'] =
        results.filter((o) => o === 'OK').length === 3 &&
        results.filter((o) => o === 'RUN_CAP').length === 5 &&
        (await s.budget('targets_total')) === '3' &&
        (await s.budget('targets_development')) === '3';
      const global = await s.repository.chargeTarget(lease, { ...caps, runAttempts: 100, globalAttempts: 3 });
      checks['theGlobalTargetCapHolds'] = global === 'TARGET_CAP' && (await s.budget('targets_total')) === '3';
      await guarded.run(SET_PAUSED, [s.repository.ledgerKeys.paused], [String(LIFETIME_SECONDS)]);
      checks['thePauseFlagRefusesATargetCharge'] =
        (await s.repository.chargeTarget(lease, { ...caps, runAttempts: 100 })) === 'PAUSED';
      await guarded.run(DELETE_KEY, [s.repository.ledgerKeys.paused], []);
      const control = await s.repository.control(lease);
      const cancel = await s.repository.requestCancel(
        run.runId,
        s.ownerHash,
        nowIso(),
        s.ending(run.runId, 0, 'CANCELLED'),
      );
      const after = await s.repository.control(lease);
      const charge = await s.repository.chargeTarget(lease, { ...caps, runAttempts: 100 });
      const reserve = await s.ledger.reserve({
        lease,
        reservationId: 'late',
        role: 'discovery',
        requestBytes: 100,
        tokenBound: 1_000,
        costMicroUsd: 0,
        limits: s.limits,
      });
      const evidence = await s.repository.append(s.batch(lease, 0, { events: [warning(run.runId, 1)] }));
      checks['cancellationStopsPaidAndTargetWorkButKeepsEvidence'] =
        control !== 'STORAGE_UNAVAILABLE' &&
        !control.cancelRequested &&
        control.leaseHeld &&
        cancel.outcome === 'REQUESTED' &&
        after !== 'STORAGE_UNAVAILABLE' &&
        after.cancelRequested &&
        charge === 'CANCELLED' &&
        reserve.outcome === 'CANCELLED' &&
        evidence.outcome === 'OK' &&
        evidence.cancelRequested;
      const wrongSeq = await s.repository.finalize(s.finalization(lease, 0));
      checks['finalizationWithAStaleSequenceWritesNothing'] =
        wrongSeq.outcome === 'SEQUENCE' && wrongSeq.latestSeq === 1 && (await s.budget('calls_total')) === '12';
      const results2 = await times(5, () => s.repository.finalize(s.finalization(lease, 1, 'PARTIAL')));
      const winner = results2.find((result) => result.outcome === 'OK');
      checks['anAcceptedCancelDecidesHowTheRunEnds'] = winner?.outcome === 'OK' && winner.status === 'CANCELLED';
      checks['concurrentFinalizationAppliesOnceAndReleasesOnce'] =
        count(results2, 'OK') === 1 &&
        count(results2, 'LEASE_LOST') === 4 &&
        (await s.budget('calls_total')) === '0' &&
        (await s.length(s.repository.keys.events(run.runId))) === 3;
      const lateAppend = await s.repository.append(s.batch(lease, 1, { events: [warning(run.runId, 4)] }));
      const lateAdmit = await s.admit(run);
      const lateCancel = await s.repository.requestCancel(run.runId, s.ownerHash, nowIso(), s.ending(run.runId, 0, 'CANCELLED'));
      checks['aTerminalRunIsNeverReopened'] =
        lateAppend.outcome === 'LEASE_LOST' && lateAdmit.outcome === 'NOT_QUEUED' && lateCancel.outcome === 'TERMINAL';
      await s.bounded(s.repository.keys.report(run.runId));
    }
    {
      const s = space('complete');
      const { lease } = await s.admitted();
      checks['completionNeedsVerification'] =
        (await s.repository.finalize(s.finalization(lease, 0, 'COMPLETE'))).outcome === 'BAD_TRANSITION' &&
        (await s.budget('calls_total')) === '12';
    }
    {
      const s = space('queuedcancel');
      const run = await s.queued();
      const results = await times(5, () =>
        s.repository.requestCancel(run.runId, s.ownerHash, nowIso(), s.ending(run.runId, 0, 'CANCELLED', 'CANCELLED')),
      );
      const admit = await s.admit(run);
      checks['aQueuedRunIsCancelledOnceAndCannotThenRun'] =
        count(results, 'ENDED') === 1 &&
        count(results, 'TERMINAL') === 4 &&
        admit.outcome === 'NOT_QUEUED' &&
        (await s.length(s.repository.keys.events(run.runId))) === 2 &&
        !(await s.exists(s.repository.keys.queue(s.ownerHash)));
    }
    {
      const s = space('deadline');
      const { lease } = await s.admitted({ durationMs: SHORT_MS, leaseTtlMs: 60_000 });
      await sleep(SHORT_MS + 1_000);
      checks['noTargetChargeAfterTheRunDeadline'] =
        (await s.repository.chargeTarget(lease, { budgetPhase: 'development', runAttempts: 9, globalAttempts: 99 })) ===
        'DEADLINE';
    }
    {
      const s = space('stale');
      const { run, lease } = await s.admitted({ leaseTtlMs: SHORT_MS, durationMs: SHORT_MS });
      const live = await s.repository.reconcile(s.reconciliation(run.runId, 0));
      await sleep(SHORT_MS + 1_000);
      const newer = await s.admitted({}, hex('newer'));
      const staleAppend = await s.repository.append(s.batch(lease, 0, { events: [warning(run.runId, 1)] }));
      const staleCharge = await s.repository.chargeTarget(lease, {
        budgetPhase: 'development',
        runAttempts: 9,
        globalAttempts: 99,
      });
      const staleFinalize = await s.repository.finalize(s.finalization(lease, 0));
      const crossed = await s.repository.append(
        s.batch({ ...lease, runId: newer.run.runId }, 0, { events: [warning(newer.run.runId, 1)] }),
      );
      checks['aStaleWorkerCannotChangeAnything'] =
        live.outcome === 'LIVE' &&
        staleAppend.outcome === 'LEASE_LOST' &&
        staleCharge === 'LEASE_LOST' &&
        staleFinalize.outcome === 'LEASE_LOST' &&
        crossed.outcome === 'LEASE_LOST';
      const results = await times(5, () => s.repository.reconcile(s.reconciliation(run.runId, 0)));
      const ended = await s.repository.read(run.runId, s.ownerHash, null);
      checks['anAbandonedRunIsReconciledOnceAndReleasesNothing'] =
        count(results, 'RECONCILED') === 1 &&
        count(results, 'NOT_ACTIVE') === 4 &&
        ended.outcome === 'OK' &&
        ended.value.status === 'FAILED' &&
        ended.value.errorCode === 'INTERRUPTED' &&
        // Both envelopes: the abandoned one stays charged beside the newer run's.
        (await s.budget('calls_total')) === '24';
      const held = await s.repository.control(newer.lease);
      checks['reconciliationLeavesTheNewerLeaseAlone'] = held !== 'STORAGE_UNAVAILABLE' && held.leaseHeld;
    }
    {
      const s = space('compare');
      const limits = { maxManual: 5, globalAttempts: 5_000, leaseTtlMs: 60_000 };
      const { run, lease } = await s.admitted();
      const early = await s.repository.compareBegin(run.runId, s.ownerHash, limits);
      await s.repository.finalize(s.finalization(lease, 0));
      const noModel = await s.repository.compareBegin(run.runId, s.ownerHash, limits);
      const second = await s.admitted();
      await s.repository.append(s.batch(second.lease, 0, { freeze: FREEZE }));
      await s.repository.finalize(s.finalization(second.lease, 0));
      checks['comparisonNeedsAFinishedRunWithAFrozenModel'] =
        early.outcome === 'NOT_TERMINAL' && noModel.outcome === 'NO_MODEL';
      const third = await s.admitted({}, hex('third'));
      const whileExecuting = await s.repository.compareBegin(second.run.runId, s.ownerHash, limits);
      await s.repository.finalize(s.finalization(third.lease, 0, 'PARTIAL', third.run.ownerHash));
      const begun = await s.repository.compareBegin(second.run.runId, s.ownerHash, limits);
      const executeWhileComparing = await s.admit(await s.queued(hex('fourth')));
      const parallel = await s.repository.compareBegin(second.run.runId, s.ownerHash, limits);
      checks['comparisonAndExecutionShareTheOneLock'] =
        whileExecuting.outcome === 'BUSY' &&
        begun.outcome === 'OK' &&
        executeWhileComparing.outcome === 'BUSY' &&
        parallel.outcome === 'BUSY';
      const identity = begun.outcome === 'OK' ? begun.identity : '';
      const foreign = await s.repository.compareEnd(second.run.runId, `0|compare|${randomUUID()}`, null, nowIso());
      const row = {
        observation: {
          id: randomUUID(),
          phase: 'MANUAL' as const,
          input: { amountCents: 100, membership: 'standard' as const, region: 'domestic' as const, weekend: false },
          status: 'OK' as const,
          actualCents: 100,
          durationMs: 1,
          timestamp: nowIso(),
          errorCode: null,
        },
        predictedCents: 100,
        differenceCents: 0,
        match: true,
      };
      const ownEnd = await s.repository.compareEnd(second.run.runId, identity, row, nowIso());
      const again = await s.repository.compareEnd(second.run.runId, identity, row, nowIso());
      checks['onlyTheHolderEndsAComparisonOnce'] =
        foreign === 'LEASE_LOST' &&
        ownEnd === 'OK' &&
        again === 'LEASE_LOST' &&
        (await s.length(s.repository.keys.manual(second.run.runId))) === 1;
      let accepted = 1;
      let quota = 0;
      for (let i = 0; i < 6; i += 1) {
        const next = await s.repository.compareBegin(second.run.runId, s.ownerHash, limits);
        if (next.outcome === 'OK') {
          accepted += 1;
          await s.repository.compareEnd(second.run.runId, next.identity, null, nowIso());
        } else if (next.outcome === 'QUOTA') quota += 1;
      }
      checks['theComparisonQuotaHolds'] =
        accepted === 5 && quota === 2 && (await s.budget('targets_manual')) === '5';
      await s.bounded(s.repository.keys.manual(second.run.runId));
    }
    {
      const s = space('phase3');
      const claimedRun = randomUUID();
      const oldRun = randomUUID();
      await guarded.run(
        SEED_PHASE3,
        [s.ledger.keys.budget, s.ledger.keys.fence, s.ledger.keys.ownerClaim(claimedRun), s.ledger.keys.run(oldRun)],
        [String(LIFETIME_SECONDS)],
      );
      const { lease } = await s.admitted();
      const chargedOnTop = (await s.budget('calls_total')) === '28' && (await s.budget('calls_development')) === '28';
      await s.repository.chargeTarget(lease, { budgetPhase: 'development', runAttempts: 9, globalAttempts: 99 });
      await s.repository.finalize(s.finalization(lease, 0));
      const reused = await s.ledger.admit({
        runId: claimedRun,
        phase: 'development',
        envelope: { calls: 12, tokens: 40_000, costMicroUsd: 0 },
        limits: s.limits,
        leaseTtlMs: 60_000,
        durationMs: 30_000,
        recordTtlSeconds: LIFETIME_SECONDS,
        oneTime: true,
      });
      const old = await s.repository.read(oldRun, s.ownerHash, null);
      checks['existingCountersAreKeptAndChargedOnTop'] =
        chargedOnTop &&
        lease.fence === 4 &&
        (await s.budget('calls_total')) === '16' &&
        (await s.budget('targets_total')) === '1';
      checks['aConsumedClaimStaysConsumedWithoutExpiry'] =
        reused.outcome === 'APPROVAL_USED' && (await s.ttl(s.ledger.keys.ownerClaim(claimedRun))) === -1;
      checks['anOldLedgerRecordIsUntouchedAndNotAnApiRun'] =
        old.outcome === 'NOT_FOUND' && (await s.field(s.ledger.keys.run(oldRun), 'tokens')) === '15706';
      checks['contestCountersAndTheFenceHaveNoExpiry'] =
        (await s.ttl(s.ledger.keys.budget)) === -1 && (await s.ttl(s.ledger.keys.fence)) === -1;
    }
    checks['runDataHasABoundedLifetime'] = expiries.length > 0 && expiries.every(Boolean);
  } finally {
    // Every key gets an expiry, also after a failure part way through. A process killed before this
    // can leave only counters, the fence or a claim without one, all under the verification prefix.
    if (touched.size > 0) await runner.run(EXPIRE_ALL, [...touched], [String(LIFETIME_SECONDS)]);
  }

  return { passed: Object.values(checks).every(Boolean), checks, keysTouched: [...touched] };
}
