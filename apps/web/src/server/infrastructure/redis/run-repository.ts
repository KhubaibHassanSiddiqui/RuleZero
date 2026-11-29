// RunRepository over the scripts in run-repository-scripts.ts. Everything read back from storage is
// parsed again before it is used. Nothing here logs a stored value.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { uiSnapshotSchema, workflowMappingSchema } from '../../domain/experiment/ui';
import { parseRuleModel } from '../../domain/pricing/rule-model';
import { runEventSchema, type RunEvent, type TerminalStatus } from '../../domain/run/events';
import {
  attemptInfoSchema,
  candidateInfoSchema,
  holdoutPlanSchema,
  manualComparisonSchema,
  runLimitsInfoSchema,
} from '../../domain/run/export';
import { NO_USAGE, runSnapshotSchema, runUsageSchema } from '../../domain/run/snapshot';
import { isRunStatus, isTerminalStatus, TERMINAL_STATUSES } from '../../domain/run/state';
import { verificationSummarySchema } from '../../domain/run/verification';
import type { RunLease } from '../../ports/budget';
import {
  EVENT_PAGE_SIZE,
  MAX_CANDIDATE_BYTES,
  MAX_REPORT_BYTES,
  MAX_RUN_EVENT_BYTES,
  MAX_STORED_CANDIDATES,
  MAX_STORED_OBSERVATIONS,
  MIN_SECONDS_AFTER_ADMISSION,
  QUEUED_RETENTION_SECONDS,
  type Ending,
  type RateRule,
  type ReadOutcome,
  type RunPatch,
  type RunRepository,
  type StoredModel,
  type StoredRun,
} from '../../ports/run-repository';
import { quoteModelSchema } from '../../../shared/contract/quote-model';
import type { ScriptRunner } from '../../ports/script-runner';
import { MAX_EVENT_BYTES, MAX_EVENTS } from '../../application/run-events';
import { admissionCall, ledgerKeys, leaseIdentity } from './run-ledger';
import {
  ADMIT_EXECUTION_SCRIPT,
  APPEND_SCRIPT,
  CANCEL_EXECUTION_SCRIPT,
  CHARGE_TARGET_SCRIPT,
  COMPARE_BEGIN_SCRIPT,
  COMPARE_END_SCRIPT,
  CONTROL_SCRIPT,
  CREATE_SCRIPT,
  FINALIZE_EXECUTION_SCRIPT,
  RATE_AVAILABLE_SCRIPT,
  RATE_SCRIPT,
  READ_SCRIPT,
  RECONCILE_SCRIPT,
} from './run-repository-scripts';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const OWNER_HASH = /^[0-9a-f]{64}$/;
const ROUTE = /^[a-z-]{1,20}$/;

const assert = (condition: boolean) => {
  if (!condition) throw new RangeError('invalid repository argument');
};
const assertRun = (runId: string) => {
  assert(UUID.test(runId));
};
const assertOwner = (ownerHash: string) => {
  assert(OWNER_HASH.test(ownerHash));
};

export function repositoryKeys(prefix: string, retentionPrefix = prefix) {
  const run = (kind: string) => (runId: string) => `${retentionPrefix}${kind}:${runId}`;
  return {
    doc: run('doc'),
    events: run('events'),
    attempts: run('obs'),
    candidates: run('models'),
    manual: run('manual'),
    report: run('report'),
    idempotency: (ownerHash: string, key: string) => `${prefix}idem:${ownerHash}:${key}`,
    queue: (ownerHash: string) => `${prefix}queue:${ownerHash}`,
    rate: (route: string, scope: string, window: number) => `${prefix}rl:${route}:${scope}:${window}`,
  };
}

const jsonOf = <T extends z.ZodType>(schema: T, text: string): z.output<T> => schema.parse(JSON.parse(text) as unknown);

const flatSchema = z.array(z.string());
const listSchema = z.array(z.string());

const count = z.coerce.number().int().min(0);

/** Parsed again by the language it says it is in. Its domain was checked when it was proposed. */
function storedModel(candidate: unknown): StoredModel {
  const general = quoteModelSchema.safeParse(candidate);
  if (general.success) return general.data;
  const parsed = parseRuleModel(candidate);
  if (!parsed.ok) throw new Error('stored model is invalid');
  return parsed.model;
}

function storedRun(runId: string, flat: readonly string[], leaseHeld: boolean): StoredRun {
  const fields = new Map<string, string>();
  for (let index = 0; index + 1 < flat.length; index += 2) fields.set(flat[index] ?? '', flat[index + 1] ?? '');
  const text = (name: string) => z.string().parse(fields.get(name));
  const optional = <T extends z.ZodType>(name: string, schema: T): z.output<T> | null => {
    const value = fields.get(name);
    return value === undefined || value === '' ? null : jsonOf(schema, value);
  };
  const status = text('status');
  if (!isRunStatus(status)) throw new Error('unknown stored status');
  const model = fields.get('model');
  const parsedModel = model === undefined ? null : storedModel(JSON.parse(model) as unknown);
  const errorCode = fields.get('errorCode');
  const endedAt = fields.get('endedAt');
  return {
    runId,
    targetUrl: text('targetUrl'),
    mode: z.enum(['ui', 'api']).parse(fields.get('mode')),
    status,
    round: count.parse(fields.get('round')),
    rev: count.parse(fields.get('rev')),
    latestSeq: count.parse(fields.get('latestSeq')),
    eventBytes: count.parse(fields.get('eventBytes')),
    createdAt: text('createdAt'),
    updatedAt: text('updatedAt'),
    endedAt: endedAt === undefined || endedAt === '' ? null : endedAt,
    cancelRequested: fields.get('cancel') === '1',
    targetAttempts: count.parse(fields.get('targetAttempts')),
    validTrainingObservations: count.parse(fields.get('validTraining')),
    candidateCount: count.parse(fields.get('candidateCount')),
    counterexampleCount: count.parse(fields.get('counterexampleCount')),
    usage: optional('usage', runUsageSchema) ?? NO_USAGE,
    frozenModel: parsedModel,
    modelHash: fields.get('modelHash') || null,
    verification: optional('verification', verificationSummarySchema),
    limitations: optional('limitations', runSnapshotSchema.shape.limitations) ?? [],
    errorCode: errorCode === undefined || errorCode === '' ? null : errorCode,
    idempotencyKey: text('idempotencyKey'),
    manualUsed: count.parse(fields.get('manualUsed') ?? '0'),
    limits: optional('limits', runLimitsInfoSchema),
    uiSnapshot: optional('uiSnapshot', uiSnapshotSchema),
    mapping: optional('mapping', workflowMappingSchema),
    holdoutPlan: optional('holdoutPlan', holdoutPlanSchema),
    leaseHeld,
  };
}

function patchFields(patch: RunPatch, nowIso: string): string[] {
  const pairs: [string, string | number | undefined][] = [
    ['updatedAt', nowIso],
    ['status', patch.status],
    ['round', patch.round],
    ['usage', patch.usage && JSON.stringify(patch.usage)],
    ['verification', patch.verification && JSON.stringify(patch.verification)],
    ['candidateCount', patch.candidateCount],
    ['counterexampleCount', patch.counterexampleCount],
    ['validTraining', patch.validTrainingObservations],
    ['uiSnapshot', patch.uiSnapshot && JSON.stringify(patch.uiSnapshot)],
    ['mapping', patch.mapping && JSON.stringify(patch.mapping)],
    ['holdoutPlan', patch.holdoutPlan && JSON.stringify(patch.holdoutPlan)],
  ];
  return pairs.flatMap(([name, value]) => (value === undefined ? [] : [name, String(value)]));
}

const bytesOf = (text: string) => Buffer.byteLength(text, 'utf8');

function endingEvents(ending: Ending): [string, string] {
  const [first, second, ...rest] = ending.events.map((event) => JSON.stringify(event));
  if (first === undefined || second === undefined || rest.length > 0) throw new RangeError('an ending has two events');
  return [first, second];
}

const parseTerminal = (value: string): TerminalStatus => z.enum(TERMINAL_STATUSES).parse(value);

export interface RepositoryOptions {
  /** The ledger's prefix: both share the lease, the budget and the pause flag. */
  readonly keyPrefix: string;
  /** How long run data is kept, from creation (RETENTION_HOURS). */
  readonly retentionSeconds: number;
  readonly now?: () => number;
  readonly newId?: () => string;
}

export function createRunRepository(runner: ScriptRunner, options: RepositoryOptions) {
  const { keyPrefix, retentionSeconds } = options;
  const now = options.now ?? Date.now;
  const newId = options.newId ?? randomUUID;
  const ledger = ledgerKeys(keyPrefix);
  const keys = repositoryKeys(keyPrefix);

  /** `undefined`: the reply was lost, so the write may or may not have happened. */
  async function call(script: string, scriptKeys: string[], args: (string | number)[]): Promise<unknown> {
    try {
      return await runner.run(script, scriptKeys, args.map(String));
    } catch {
      return undefined;
    }
  }

  const rateKeys = (ownerHash: string, rule: RateRule): [string, string] => {
    assert(ROUTE.test(rule.route));
    const window = Math.floor(now() / 1000 / rule.windowSeconds);
    return [keys.rate(rule.route, ownerHash, window), keys.rate(rule.route, 'all', window)];
  };

  async function readRaw<T>(
    runId: string,
    ownerHash: string,
    rule: RateRule | null,
    mode: 'RUN' | 'PAGE' | 'EVIDENCE',
    after: number,
    build: (run: StoredRun, rest: unknown[]) => T,
  ): Promise<ReadOutcome<T>> {
    assertRun(runId);
    assertOwner(ownerHash);
    assert(Number.isInteger(after) && after >= 0);
    const [ownerKey, globalKey] = rule
      ? rateKeys(ownerHash, rule)
      : [keys.rate('none', ownerHash, 0), keys.rate('none', 'all', 0)];
    const reply = await call(
      READ_SCRIPT,
      [
        ownerKey,
        globalKey,
        keys.doc(runId),
        ledger.active,
        keys.events(runId),
        keys.attempts(runId),
        keys.candidates(runId),
        keys.manual(runId),
        keys.report(runId),
      ],
      [
        ownerHash,
        rule?.ownerLimit ?? 0,
        rule?.globalLimit ?? 0,
        rule?.windowSeconds ?? 1,
        mode,
        after,
        EVENT_PAGE_SIZE,
      ],
    );
    if (!Array.isArray(reply)) return { outcome: 'STORAGE_UNAVAILABLE' };
    const [outcome, held, flat, ...rest] = reply as unknown[];
    if (outcome === 'NOT_FOUND' || outcome === 'RATE_LIMIT') return { outcome };
    if (outcome !== 'OK') return { outcome: 'STORAGE_UNAVAILABLE' };
    try {
      return { outcome: 'OK', value: build(storedRun(runId, flatSchema.parse(flat), held === '1'), rest) };
    } catch {
      return { outcome: 'STORAGE_UNAVAILABLE' };
    }
  }

  const eventsOf = (value: unknown): RunEvent[] => listSchema.parse(value).map((text) => jsonOf(runEventSchema, text));

  const sequenceOf = (reply: unknown): number | null => {
    const match = typeof reply === 'string' ? /^SEQUENCE:(\d{1,4})$/.exec(reply) : null;
    return match ? Number(match[1]) : null;
  };

  const oneOf = <const T extends string>(reply: unknown, allowed: readonly T[]): T | 'STORAGE_UNAVAILABLE' =>
    allowed.find((value) => value === reply) ?? 'STORAGE_UNAVAILABLE';

  const repository: RunRepository = {
    async rate(ownerHash, rule) {
      assertOwner(ownerHash);
      const reply = await call(RATE_SCRIPT, rateKeys(ownerHash, rule), [
        rule.ownerLimit,
        rule.globalLimit,
        rule.windowSeconds,
      ]);
      return oneOf(reply, ['OK', 'RATE_LIMIT']);
    },

    async rateAvailable(ownerHash, rule) {
      assertOwner(ownerHash);
      const [ownerKey] = rateKeys(ownerHash, rule);
      return oneOf(await call(RATE_AVAILABLE_SCRIPT, [ownerKey], [rule.ownerLimit]), ['OK', 'RATE_LIMIT']);
    },

    async create(request) {
      const { runId, ownerHash, idempotencyKey, requestHash, targetUrl, nowIso, rate } = request;
      assertRun(runId);
      assertOwner(ownerHash);
      assert(UUID.test(idempotencyKey) && OWNER_HASH.test(requestHash));
      const fields: [string, string][] = [
        ['owner', ownerHash],
        ['targetUrl', targetUrl],
        ['mode', 'ui'],
        ['status', 'QUEUED'],
        ['round', '0'],
        ['rev', '0'],
        ['latestSeq', '0'],
        ['eventBytes', '0'],
        ['createdAt', nowIso],
        ['updatedAt', nowIso],
        ['cancel', '0'],
        ['targetAttempts', '0'],
        ['validTraining', '0'],
        ['candidateCount', '0'],
        ['counterexampleCount', '0'],
        ['manualUsed', '0'],
        // Empty until the freeze, which may set it once.
        ['modelHash', ''],
        ['idempotencyKey', idempotencyKey],
      ];
      const reply = await call(
        CREATE_SCRIPT,
        [keys.idempotency(ownerHash, idempotencyKey), keys.queue(ownerHash), keys.doc(runId), ...rateKeys(ownerHash, rate)],
        [
          runId,
          requestHash,
          Math.min(QUEUED_RETENTION_SECONDS, retentionSeconds),
          rate.ownerLimit,
          rate.globalLimit,
          rate.windowSeconds,
          ...fields.flat(),
        ],
      );
      const existing = typeof reply === 'string' ? /^(REPLAY|OWNER_BUSY):([0-9a-f-]{36})$/.exec(reply) : null;
      if (existing) return { outcome: existing[1] as 'REPLAY' | 'OWNER_BUSY', runId: existing[2] ?? '' };
      return { outcome: oneOf(reply, ['CREATED', 'CONFLICT', 'RATE_LIMIT']) };
    },

    async admit(request, execution) {
      const { ownerHash, idempotencyKey, limits, targetAttemptCap, nowIso } = execution;
      assertRun(request.runId);
      assertOwner(ownerHash);
      assert(UUID.test(idempotencyKey) && !request.oneTime);
      const ledgerCall = admissionCall(ledger, request, newId());
      const reply = await call(
        ADMIT_EXECUTION_SCRIPT,
        [
          ...ledgerCall.keys,
          keys.doc(request.runId),
          keys.idempotency(ownerHash, idempotencyKey),
          keys.queue(ownerHash),
        ],
        [
          ...ledgerCall.args,
          ownerHash,
          targetAttemptCap,
          limits.targetAttempts,
          nowIso,
          retentionSeconds,
          Math.min(MIN_SECONDS_AFTER_ADMISSION, retentionSeconds),
          JSON.stringify(limits),
        ],
      );
      return ledgerCall.read(reply);
    },

    async append(batch) {
      const { lease, patch } = batch;
      assertRun(lease.runId);
      // A run is ended only by finalization, cancellation or reconciliation.
      assert(patch.status === undefined || !isTerminalStatus(patch.status));
      const events = batch.events.map((event) => JSON.stringify(event));
      const attempts = batch.attempts.map((attempt) => JSON.stringify(attemptInfoSchema.parse(attempt)));
      const candidates = batch.candidates.map((candidate) => JSON.stringify(candidateInfoSchema.parse(candidate)));
      assert(candidates.every((text) => bytesOf(text) <= MAX_CANDIDATE_BYTES));
      assert(events.every((text) => bytesOf(text) <= MAX_EVENT_BYTES));
      const fields = patchFields(patch, batch.nowIso);
      const costs = batch.privateCosts.flatMap(({ reservationId, microUsd }) => [
        `${reservationId}:gatewayCost`,
        String(microUsd),
      ]);
      const scriptKeys = [
        ledger.active,
        keys.doc(lease.runId),
        keys.events(lease.runId),
        keys.attempts(lease.runId),
        keys.candidates(lease.runId),
        ledger.calls(lease.runId),
      ];
      const args = [
        leaseIdentity(lease),
        batch.expectedRev,
        batch.freeze?.modelHash ?? '',
        batch.freeze ? JSON.stringify(batch.freeze.model) : '',
        MAX_EVENTS,
        MAX_RUN_EVENT_BYTES,
        MAX_STORED_OBSERVATIONS,
        MAX_STORED_CANDIDATES,
        batch.events[0]?.seq ?? 0,
        events.reduce((sum, text) => sum + bytesOf(text), 0),
        events.length,
        attempts.length,
        candidates.length,
        fields.length,
        costs.length,
        ...events,
        ...attempts,
        ...candidates,
        ...fields,
        ...costs,
      ];
      // The one write that may be resent: the revision check makes a second application a no-op.
      const reply = (await call(APPEND_SCRIPT, scriptKeys, args)) ?? (await call(APPEND_SCRIPT, scriptKeys, args));
      if (reply === 'OK:0' || reply === 'OK:1') return { outcome: 'OK', cancelRequested: reply === 'OK:1' };
      return { outcome: oneOf(reply, ['LEASE_LOST', 'RUN_CLOSED', 'CONFLICT', 'ALREADY_FROZEN', 'TOO_LARGE']) };
    },

    async chargeTarget(lease, limits) {
      assertRun(lease.runId);
      const reply = await call(
        CHARGE_TARGET_SCRIPT,
        [ledger.active, ledger.paused, keys.doc(lease.runId), ledger.run(lease.runId), ledger.budget],
        [leaseIdentity(lease), limits.budgetPhase, limits.runAttempts, limits.globalAttempts],
      );
      return oneOf(reply, [
        'OK',
        'LEASE_LOST',
        'PAUSED',
        'RUN_CLOSED',
        'CANCELLED',
        'DEADLINE',
        'RUN_CAP',
        'TARGET_CAP',
      ]);
    },

    async control(lease: RunLease) {
      assertRun(lease.runId);
      const reply = await call(CONTROL_SCRIPT, [ledger.active, keys.doc(lease.runId)], [leaseIdentity(lease)]);
      const match = typeof reply === 'string' ? /^([01]):([01])$/.exec(reply) : null;
      return match ? { cancelRequested: match[1] === '1', leaseHeld: match[2] === '1' } : 'STORAGE_UNAVAILABLE';
    },

    async requestCancel(runId, ownerHash, nowIso, queued) {
      assertRun(runId);
      assertOwner(ownerHash);
      const reply = await call(
        CANCEL_EXECUTION_SCRIPT,
        [keys.doc(runId), ledger.run(runId), keys.events(runId), keys.queue(ownerHash)],
        [ownerHash, runId, nowIso, ...endingEvents(queued)],
      );
      const match = typeof reply === 'string' ? /^(REQUESTED|ENDED|TERMINAL):([A-Z]+)$/.exec(reply) : null;
      if (match && isRunStatus(match[2] ?? '')) {
        return { outcome: match[1] as 'REQUESTED' | 'ENDED' | 'TERMINAL', status: match[2] as StoredRun['status'] };
      }
      return { outcome: oneOf(reply, ['NOT_FOUND']) };
    },

    async finalize(request) {
      const { lease, computed, cancelled } = request;
      assertRun(lease.runId);
      assertOwner(request.ownerHash);
      assert(bytesOf(request.report) <= MAX_REPORT_BYTES);
      const fields: [string, string][] = [
        ['usage', JSON.stringify(request.usage)],
        ['limitations', JSON.stringify(request.limitations)],
        ...(request.verification ? [['verification', JSON.stringify(request.verification)] as [string, string]] : []),
      ];
      const reply = await call(
        FINALIZE_EXECUTION_SCRIPT,
        [
          ledger.active,
          ledger.run(lease.runId),
          ledger.budget,
          keys.doc(lease.runId),
          keys.events(lease.runId),
          keys.report(lease.runId),
          keys.queue(request.ownerHash),
        ],
        [
          leaseIdentity(lease),
          request.nowIso,
          lease.runId,
          request.firstSeq,
          request.report,
          computed.status,
          computed.errorCode ?? '',
          cancelled.errorCode ?? '',
          ...endingEvents(computed),
          ...endingEvents(cancelled),
          ...fields.flat(),
        ],
      );
      const latestSeq = sequenceOf(reply);
      if (latestSeq !== null) return { outcome: 'SEQUENCE', latestSeq };
      const ok = typeof reply === 'string' ? /^OK:([A-Z]+)$/.exec(reply) : null;
      if (ok) return { outcome: 'OK', status: parseTerminal(ok[1] ?? '') };
      return { outcome: oneOf(reply, ['LEASE_LOST', 'RUN_CLOSED', 'BAD_TRANSITION']) };
    },

    async reconcile(request) {
      assertRun(request.runId);
      assertOwner(request.ownerHash);
      const reply = await call(
        RECONCILE_SCRIPT,
        [
          ledger.active,
          keys.doc(request.runId),
          ledger.run(request.runId),
          keys.events(request.runId),
          keys.queue(request.ownerHash),
        ],
        [
          request.ownerHash,
          request.runId,
          request.nowIso,
          request.firstSeq,
          JSON.stringify(request.limitations),
          ...endingEvents(request.cancelled),
          ...endingEvents(request.partial),
          ...endingEvents(request.failed),
        ],
      );
      const latestSeq = sequenceOf(reply);
      if (latestSeq !== null) return { outcome: 'SEQUENCE', latestSeq };
      const done = typeof reply === 'string' ? /^RECONCILED:([A-Z]+)$/.exec(reply) : null;
      if (done) return { outcome: 'RECONCILED', status: parseTerminal(done[1] ?? '') };
      return { outcome: oneOf(reply, ['LIVE', 'NOT_ACTIVE']) };
    },

    read: (runId, ownerHash, rule) => readRaw(runId, ownerHash, rule, 'RUN', 0, (run) => run),

    readEvents: (runId, ownerHash, after, rule) =>
      readRaw(runId, ownerHash, rule, 'PAGE', after, (run, rest) => ({ run, events: eventsOf(rest[0]) })),

    readEvidence: (runId, ownerHash, rule) =>
      readRaw(runId, ownerHash, rule, 'EVIDENCE', 0, (run, rest) => ({
        run,
        events: eventsOf(rest[0]),
        attempts: listSchema.parse(rest[1]).map((text) => jsonOf(attemptInfoSchema, text)),
        candidates: listSchema.parse(rest[2]).map((text) => jsonOf(candidateInfoSchema, text)),
        manual: listSchema.parse(rest[3]).map((text) => jsonOf(manualComparisonSchema, text)),
        report: typeof rest[4] === 'string' && rest[4] !== '' ? rest[4] : null,
      })),

    async compareBegin(runId, ownerHash, limits) {
      assertRun(runId);
      assertOwner(ownerHash);
      const reply = await call(
        COMPARE_BEGIN_SCRIPT,
        [ledger.active, ledger.paused, keys.doc(runId), ledger.budget, ledger.fence],
        [ownerHash, newId(), limits.leaseTtlMs, limits.maxManual, limits.globalAttempts],
      );
      const ok = typeof reply === 'string' ? /^OK:(\d+\|compare\|[A-Za-z0-9-]+)$/.exec(reply) : null;
      if (ok) return { outcome: 'OK', identity: ok[1] ?? '' };
      return {
        outcome: oneOf(reply, [
          'NOT_FOUND',
          'NOT_TERMINAL',
          'NO_MODEL',
          'PAUSED',
          'QUOTA',
          'BUSY',
          'TARGET_CAP',
        ]),
      };
    },

    async compareEnd(runId, identity, row, nowIso) {
      assertRun(runId);
      const reply = await call(
        COMPARE_END_SCRIPT,
        [ledger.active, keys.doc(runId), keys.manual(runId)],
        [identity, row ? JSON.stringify(manualComparisonSchema.parse(row)) : '', nowIso],
      );
      return oneOf(reply, ['OK', 'LEASE_LOST']);
    },
  };

  return { ...repository, keys, ledgerKeys: ledger };
}
