// The HTTP routes of docs/06. Each handler checks the request, the origin, the owner and the rate
// limit, calls one use case and maps its outcome. An unguessable run ID authorizes nothing: every
// run route reads through the owner, and a foreign run answers exactly like a missing one.
//
// `request.signal` is deliberately not used to cancel a run: a refreshed page must not end it.
// Only the cancel route does.
import 'server-only';
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { openPaidRun } from '../../application/budgeted-model';
import { compareQuoteRun, compareRun, type CompareResult } from '../../application/compare-run';
import type { QuoteBrowser } from '../../application/quote-run';
import { pricingInput } from '../../../shared/contract/any-domain';
import { inputSchemaFor } from '../../../shared/contract/quote-model';
import {
  REGISTERED_TARGETS,
  registeredTargetAt,
  registeredTargetRef,
  registeredUrl,
  type RegisteredTarget,
} from '../../config/registered-targets';
import { endingFor } from '../../application/endings';
import { executeRun } from '../../application/execute-run';
import { buildExport } from '../../application/export-run';
import { HOLDOUT_RESERVE, MAX_TARGET_ATTEMPTS } from '../../application/experiment-run';
import { DEFAULT_RUN_LIMITS } from '../../application/orchestrator';
import { holdsSecret } from '../../application/run-journal';
import { isAbandoned, reconcileRun, toSnapshot } from '../../application/run-view';
import { parseWebEnv, type EnvSource, type WebEnv } from '../../config/env';
import { paidPolicy, type PaidPolicy } from '../../config/paid-policy';
import { bindLegacyMartTarget, redactedTargetUrl } from '../../config/targets';
import { BrowserFailure, type FailureCode } from '../../domain/experiment/failures';
import type { ObservationPhase } from '../../domain/experiment/observation';
import { experimentInputSchema } from '../../domain/pricing/experiment-input';
import { MAX_EXPORT_BYTES, type RunLimitsInfo } from '../../domain/run/export';
import { startRunSchema } from '../../domain/run/snapshot';
import { isActiveStatus, isTerminalStatus } from '../../domain/run/state';
import type { BrowserPort } from '../../ports/browser';
import type { LedgerRefusal } from '../../ports/budget';
import type { ModelPort, PermitRedeemer } from '../../ports/model';
import type { RateRule, ReadOutcome, StoredRun } from '../../ports/run-repository';
import type { ScriptRunner } from '../../ports/script-runner';
import type { TargetRef } from '../browser/target';
import { createRunLedger, contestKeyPrefix } from '../redis/run-ledger';
import { createRunRepository } from '../redis/run-repository';
import { requestRandomChallenge } from '../challenge/client';
import { clientAddress } from './client-address';
import { errorBody, failure, isJsonRequest, readJsonBody, reply, type ErrorCode } from './responses';
import { keyedHash, newOwnerId, openSession, sealSession, sessionConfig, sessionCookie } from './session';

/** The only external boundaries. Production has one fixed set; nothing selects another. */
export interface ApiDependencies {
  storage(env: WebEnv): ScriptRunner;
  model(env: WebEnv, permits: PermitRedeemer): ModelPort;
  browser(target: TargetRef, phase: ObservationPhase): BrowserPort;
  /** A session over a registered application. */
  quoteBrowser(entry: RegisteredTarget, hosted: boolean, phase: ObservationPhase): QuoteBrowser;
  fetch: typeof globalThis.fetch;
  now(): number;
  log(line: string): void;
  /** How often execute looks for a cancel while idle. */
  watchIntervalMs?: number;
}

const perHour = (route: string, ownerLimit: number, globalLimit: number): RateRule => ({
  route,
  ownerLimit,
  globalLimit,
  windowSeconds: 3_600,
});
const perMinute = (route: string, ownerLimit: number, globalLimit: number): RateRule => ({
  route,
  ownerLimit,
  globalLimit,
  windowSeconds: 60,
});

/**
 * Per session, and for everyone. docs/08 sets the session creation limit. The shared limits are not
 * what protects money (the ledger's caps do): they are set well above what one network may send, so
 * that a single source cannot use them up and lock everyone else out.
 */
export const RATE_RULES = {
  create: perHour('create', 2, 100),
  execute: perMinute('execute', 6, 300),
  read: perMinute('read', 90, 3_000),
  cancel: perMinute('cancel', 10, 300),
  compare: perMinute('compare', 10, 150),
  challengeBurst: { route: 'challenge', ownerLimit: 5, globalLimit: 150, windowSeconds: 600 },
  challengeHour: perHour('challenge-hour', 30, 150),
} as const satisfies Record<string, RateRule>;

/** A shared limit that is never the one that refuses: only the address's own count matters. */
const NO_SHARED_LIMIT = 1_000_000_000;
const perAddress = (route: string, limit: number, windowSeconds: number): RateRule => ({
  route,
  ownerLimit: limit,
  globalLimit: NO_SHARED_LIMIT,
  windowSeconds,
});

/**
 * Per network address, because a new session costs nothing. Judges behind one shared address share
 * these. Windows are fixed, so the daily one starts again at midnight UTC. `runAddress` counts
 * admitted runs only: it is what one network may take of the run allowance.
 */
export const ADDRESS_RULES = {
  challenge: perAddress('ip-challenge', 10, 3_600),
  create: perAddress('ip-create', 10, 3_600),
  run: perAddress('ip-run', 6, 86_400),
} as const;

/** The invocation of a comparison is short: its lease outlives the route's `maxDuration`. */
export const COMPARE_TIMEOUT_MS = 45_000;
export const COMPARE_LEASE_MS = 90_000;

/** Exactly LegacyMart's input or exactly a registered application's: anything else is refused first. */
const compareBodySchema = z.union([
  experimentInputSchema,
  ...REGISTERED_TARGETS.map((entry) => inputSchemaFor(entry.domain)),
]);

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const UNAVAILABLE_TARGET = 'The challenge is not available. Its link may have expired.';
const emptyBody = z.strictObject({});

interface Context {
  readonly env: WebEnv;
  readonly hosted: boolean;
  readonly repository: ReturnType<typeof createRunRepository>;
  readonly runner: ScriptRunner;
  readonly dependencies: ApiDependencies;
}

function contextOf(source: EnvSource, dependencies: ApiDependencies): Context | Response {
  const parsed = parseWebEnv(source);
  if (!parsed.ok) {
    // Variable names only.
    dependencies.log(JSON.stringify({ event: 'api_config_invalid', variables: parsed.invalid }));
    return failure('NOT_READY');
  }
  const env = parsed.config;
  const runner = dependencies.storage(env);
  const repository = createRunRepository(runner, {
    keyPrefix: contestKeyPrefix(env.CONTEST_NAMESPACE),
    retentionSeconds: env.RETENTION_HOURS * 3600,
    now: () => dependencies.now(),
  });
  return { env, hosted: Boolean(source['VERCEL_ENV']), repository, runner, dependencies };
}

const ownerOf = ({ env, dependencies }: Context, request: Request): string | null => {
  const config = sessionConfig(env);
  const owner = openSession(config, request.headers.get('cookie'), dependencies.now());
  return owner === null ? null : keyedHash(config.key, 'owner', owner);
};

/** Every state-changing request: the exact configured origin and a JSON body (docs/06). */
async function readMutation<T extends z.ZodType>(
  context: Context,
  request: Request,
  schema: T,
): Promise<{ ok: true; body: z.output<T> } | { ok: false; response: Response }> {
  const refuse = (code: ErrorCode) => ({ ok: false as const, response: failure(code) });
  if (request.headers.get('origin') !== context.env.APP_ORIGIN) return refuse('ORIGIN_DENIED');
  if (!isJsonRequest(request)) return refuse('INVALID_INPUT');
  const parsed = schema.safeParse(await readJsonBody(request));
  return parsed.success ? { ok: true, body: parsed.data } : refuse('INVALID_INPUT');
}

const sessionRequired = () => failure('ORIGIN_DENIED', { message: 'A valid session is required.' });

async function limited(context: Context, ownerHash: string, rule: RateRule): Promise<Response | null> {
  const outcome = await context.repository.rate(ownerHash, rule);
  return outcome === 'OK' ? null : failure(outcome);
}

/** The keyed hash of the caller's network, or null where no address can be trusted. */
const addressOf = ({ env, hosted }: Context, request: Request): string | null => {
  const address = clientAddress(request.headers, hosted);
  return address === null ? null : keyedHash(sessionConfig(env).key, 'address', address);
};

/** Checked and counted before any shared counter, so a refused network uses up nobody else's. */
async function addressLimited(context: Context, request: Request, rule: RateRule): Promise<Response | null> {
  const address = addressOf(context, request);
  return address === null ? null : limited(context, address, rule);
}

/** A registered application's address is public; a LegacyMart link holds a token and is redacted. */
const publicUrl = (context: Context, run: StoredRun) => {
  const entry = registeredTargetAt(run.targetUrl);
  return entry ? registeredUrl(entry) : redactedTargetUrl(context.env.TARGET_PUBLIC_ORIGIN);
};
const snapshotOf = (context: Context, run: StoredRun) => toSnapshot(run, publicUrl(context, run));
const nowIso = (context: Context) => new Date(context.dependencies.now()).toISOString();

/** The run as it stands, after ending it if its invocation is gone. */
async function current<T extends { run: StoredRun }>(
  context: Context,
  ownerHash: string,
  read: (rule: RateRule | null) => Promise<ReadOutcome<T>>,
  rule: RateRule | null,
): Promise<ReadOutcome<T>> {
  const first = await read(rule);
  if (first.outcome !== 'OK' || !isAbandoned(first.value.run)) return first;
  const ended = await reconcileRun(context.repository, first.value.run, ownerHash, context.dependencies.now());
  if (ended.outcome === 'STORAGE_UNAVAILABLE') return { outcome: 'STORAGE_UNAVAILABLE' };
  return read(null);
}

const readRun = (context: Context, runId: string, ownerHash: string, rule: RateRule | null) =>
  current(
    context,
    ownerHash,
    async (limit) => {
      const result = await context.repository.read(runId, ownerHash, limit);
      return result.outcome === 'OK' ? { outcome: 'OK' as const, value: { run: result.value } } : result;
    },
    rule,
  );

export function handleSession(source: EnvSource, dependencies: ApiDependencies) {
  return async (request: Request): Promise<Response> => {
    const context = contextOf(source, dependencies);
    if (context instanceof Response) return context;
    const mutation = await readMutation(context, request, emptyBody);
    if (!mutation.ok) return mutation.response;
    const config = sessionConfig(context.env);
    const nowMs = dependencies.now();
    // A still valid owner keeps its identity and gets a fresh lifetime.
    const owner = openSession(config, request.headers.get('cookie'), nowMs) ?? newOwnerId();
    return reply({ ready: true }, 200, { 'set-cookie': sessionCookie(config, sealSession(config, owner, nowMs)) });
  };
}

/** Creating a challenge starts nothing and spends no allowance. */
export function handleCreateChallenge(source: EnvSource, dependencies: ApiDependencies) {
  return async (request: Request): Promise<Response> => {
    const context = contextOf(source, dependencies);
    if (context instanceof Response) return context;
    const mutation = await readMutation(context, request, emptyBody);
    if (!mutation.ok) return mutation.response;
    const ownerHash = ownerOf(context, request);
    if (ownerHash === null) return sessionRequired();
    const crowded = await addressLimited(context, request, ADDRESS_RULES.challenge);
    if (crowded) return crowded;
    for (const rule of [RATE_RULES.challengeBurst, RATE_RULES.challengeHour]) {
      const refused = await limited(context, ownerHash, rule);
      if (refused) return refused;
    }
    const challenge = await requestRandomChallenge(
      { origin: context.env.TARGET_PUBLIC_ORIGIN, hosted: context.hosted },
      dependencies.fetch,
    );
    return challenge ? reply(challenge, 201) : failure('NOT_READY', { message: 'The target is not available.' });
  };
}

export function handleCreateRun(source: EnvSource, dependencies: ApiDependencies) {
  return async (request: Request): Promise<Response> => {
    const context = contextOf(source, dependencies);
    if (context instanceof Response) return context;
    const mutation = await readMutation(context, request, startRunSchema);
    if (!mutation.ok) return mutation.response;
    const ownerHash = ownerOf(context, request);
    if (ownerHash === null) return sessionRequired();
    const idempotencyKey = (request.headers.get('idempotency-key') ?? '').toLowerCase();
    const { targetUrl, mode } = mutation.body;
    // The API fallback is not built, whatever the configuration says.
    if (!UUID.test(idempotencyKey) || mode !== 'ui') return failure('INVALID_INPUT');
    if (!registeredTargetAt(targetUrl)) {
      try {
        bindLegacyMartTarget(targetUrl, context.env.TARGET_PUBLIC_ORIGIN, context.hosted);
      } catch (error) {
        if (!(error instanceof BrowserFailure)) throw error;
        return failure('INVALID_INPUT', { message: 'The challenge link is not an accepted target.' });
      }
    }
    const crowded = await addressLimited(context, request, ADDRESS_RULES.create);
    if (crowded) return crowded;
    const requestHash = keyedHash(sessionConfig(context.env).key, 'create', `${mode}|${targetUrl}`);
    // Assigned by the server. A refused attempt wrote nothing, so a second one may reuse it.
    const runId = randomUUID();
    const create = () =>
      context.repository.create({
        runId,
        ownerHash,
        idempotencyKey,
        requestHash,
        targetUrl,
        nowIso: nowIso(context),
        rate: RATE_RULES.create,
      });
    let outcome = await create();
    if (outcome.outcome === 'OWNER_BUSY') {
      // The owner's other run may only look busy: its invocation can be gone.
      const other = await readRun(context, outcome.runId, ownerHash, null);
      if (other.outcome === 'OK' && isTerminalStatus(other.value.run.status)) outcome = await create();
    }
    switch (outcome.outcome) {
      case 'CREATED':
        return reply({ runId, status: 'QUEUED' }, 202);
      case 'REPLAY':
        return reply({ runId: outcome.runId, status: 'QUEUED' }, 202);
      case 'OWNER_BUSY':
        return failure('BUSY', { message: 'Finish or cancel your other run first.' });
      default:
        return failure(outcome.outcome);
    }
  };
}

const admissionError = (refusal: LedgerRefusal): ErrorCode => {
  switch (refusal) {
    case 'BUSY':
      return 'BUSY';
    case 'RATE_LIMIT':
      return 'RATE_LIMIT';
    case 'PHASE_CAP':
    case 'GLOBAL_CAP':
    case 'PHASE_COST_CAP':
    case 'GLOBAL_COST_CAP':
    case 'TARGET_CAP':
      return 'BUDGET_EXCEEDED';
    case 'PAUSED':
      return 'NOT_READY';
    case 'NOT_FOUND':
      return 'NOT_FOUND';
    case 'DUPLICATE':
      return 'CONFLICT';
    default:
      return 'STORAGE_UNAVAILABLE';
  }
};

const effectiveLimits = (env: WebEnv, policy: PaidPolicy): RunLimitsInfo => {
  const targetAttempts = Math.min(env.MAX_RUN_TARGET_ATTEMPTS, MAX_TARGET_ATTEMPTS);
  return {
    modelCalls: policy.envelope.calls,
    reportedTokens: policy.envelope.tokens,
    targetAttempts,
    holdoutAttempts: Math.min(HOLDOUT_RESERVE, targetAttempts),
    refinementRounds: env.MAX_REFINEMENT_ROUNDS,
    durationMs: policy.durationMs,
    manualComparisons: env.MAX_MANUAL_COMPARES,
  };
};

const serverSecrets = (env: WebEnv): string[] => [
  env.LITELLM_API_KEY,
  env.UPSTASH_REDIS_REST_TOKEN,
  env.SESSION_SIGNING_SECRET,
];

const challengeToken = (target: TargetRef): string => new URL(target.pageUrl).pathname.split('/').at(-1) ?? '';

export function handleExecute(source: EnvSource, dependencies: ApiDependencies) {
  return async (request: Request, runId: string): Promise<Response> => {
    const context = contextOf(source, dependencies);
    if (context instanceof Response) return context;
    const mutation = await readMutation(context, request, emptyBody);
    if (!mutation.ok) return mutation.response;
    const ownerHash = ownerOf(context, request);
    if (ownerHash === null || !UUID.test(runId)) return failure('NOT_FOUND');
    const refused = await limited(context, ownerHash, RATE_RULES.execute);
    if (refused) return refused;

    /** What a repeated, concurrent or late execute is told. It starts nothing. */
    const standing = (run: StoredRun): Response =>
      isActiveStatus(run.status) ? reply({ status: run.status }, 202) : reply(snapshotOf(context, run));

    const found = await readRun(context, runId, ownerHash, null);
    if (found.outcome !== 'OK') return failure(found.outcome);
    const { run } = found.value;
    if (run.status !== 'QUEUED') return standing(run);

    // While runs are paused, or the configuration is incomplete, there is no policy and the run
    // stays queued. There is no exception to this.
    const built = paidPolicy(context.env);
    if (!built.ok || built.policy.durationMs <= DEFAULT_RUN_LIMITS.verificationReserveMs) return failure('NOT_READY');
    const { policy } = built;
    const entry = registeredTargetAt(run.targetUrl);
    let target: TargetRef;
    try {
      target = entry
        ? registeredTargetRef(entry, context.hosted)
        : bindLegacyMartTarget(run.targetUrl, context.env.TARGET_PUBLIC_ORIGIN, context.hosted);
    } catch (error) {
      if (!(error instanceof BrowserFailure)) throw error;
      return failure('NOT_READY');
    }

    // Looked at here, counted only once the run is admitted: a busy or refused attempt costs the
    // network nothing. One lease at a time keeps two admissions from passing this look together.
    const address = addressOf(context, request);
    if (address !== null) {
      const room = await context.repository.rateAvailable(address, ADDRESS_RULES.run);
      if (room !== 'OK') return failure(room);
    }

    const limits = effectiveLimits(context.env, policy);
    const ledger = createRunLedger(context.runner, contestKeyPrefix(context.env.CONTEST_NAMESPACE));
    const startedAt = dependencies.now();
    const opened = await openPaidRun({
      runId,
      policy,
      ledger,
      model: dependencies.model(context.env, ledger),
      admit: (admission) =>
        context.repository.admit(admission, {
          ownerHash,
          idempotencyKey: run.idempotencyKey,
          limits,
          targetAttemptCap: context.env.GLOBAL_MAX_TARGET_ATTEMPTS,
          nowIso: nowIso(context),
        }),
    });
    if (!opened.ok) {
      if (opened.refusal !== 'NOT_QUEUED') return failure(admissionError(opened.refusal));
      const again = await readRun(context, runId, ownerHash, null);
      return again.outcome === 'OK' ? standing(again.value.run) : failure(again.outcome);
    }
    // The run is admitted and goes ahead either way; a count that could not be stored is only logged.
    if (address !== null && (await context.repository.rate(address, ADDRESS_RULES.run)) === 'STORAGE_UNAVAILABLE') {
      dependencies.log(JSON.stringify({ event: 'address_count_failed' }));
    }

    const result = await executeRun({
      repository: context.repository,
      lease: opened.run.lease,
      ownerHash,
      model: opened.run,
      createBrowser: (phase) => dependencies.browser(target, phase),
      ...(entry
        ? {
            quote: {
              domain: entry.domain,
              labels: entry.labels,
              disclosures: entry.disclosures,
              createBrowser: (phase: ObservationPhase) => dependencies.quoteBrowser(entry, context.hosted, phase),
            },
          }
        : {}),
      targetLimits: {
        budgetPhase: policy.phase,
        runAttempts: limits.targetAttempts,
        globalAttempts: context.env.GLOBAL_MAX_TARGET_ATTEMPTS,
      },
      limits: {
        durationMs: limits.durationMs,
        maxModelCalls: limits.modelCalls,
        maxTokens: limits.reportedTokens,
        maxTargetAttempts: limits.targetAttempts,
        maxRounds: limits.refinementRounds,
      },
      holdoutSeed: () => randomBytes(32).toString('hex'),
      // A registered application's address holds no token.
      secrets: [...(entry ? [] : [challengeToken(target)]), ...serverSecrets(context.env)],
      now: () => dependencies.now(),
      ...(dependencies.watchIntervalMs === undefined ? {} : { watchIntervalMs: dependencies.watchIntervalMs }),
    });
    // Codes and counts only: never an address, a token, a cost or reply text.
    dependencies.log(
      JSON.stringify({
        event: 'run_executed',
        finalize: result.finalize.outcome,
        defect: result.defect,
        calls: result.calls,
        totalMs: dependencies.now() - startedAt,
      }),
    );
    if (result.finalize.outcome !== 'OK') return failure('STORAGE_UNAVAILABLE');
    const ended = await context.repository.read(runId, ownerHash, null);
    return ended.outcome === 'OK' ? reply(snapshotOf(context, ended.value)) : failure(ended.outcome);
  };
}

/** Session and run ID of a read. A bad one is indistinguishable from a run that does not exist. */
function readerOf(context: Context, request: Request, runId: string): string | null {
  const ownerHash = ownerOf(context, request);
  return UUID.test(runId) ? ownerHash : null;
}

export function handleSnapshot(source: EnvSource, dependencies: ApiDependencies) {
  return async (request: Request, runId: string): Promise<Response> => {
    const context = contextOf(source, dependencies);
    if (context instanceof Response) return context;
    const ownerHash = readerOf(context, request, runId);
    if (ownerHash === null) return failure('NOT_FOUND');
    const found = await readRun(context, runId, ownerHash, RATE_RULES.read);
    return found.outcome === 'OK' ? reply(snapshotOf(context, found.value.run)) : failure(found.outcome);
  };
}

const cursorOf = (url: string): number | null => {
  const parameters = new URL(url).searchParams;
  if ([...parameters.keys()].some((key) => key !== 'after') || parameters.getAll('after').length > 1) return null;
  const text = parameters.get('after') ?? '0';
  return /^(0|[1-9]\d{0,3})$/.test(text) && Number(text) <= 1_000 ? Number(text) : null;
};

export function handleEvents(source: EnvSource, dependencies: ApiDependencies) {
  return async (request: Request, runId: string): Promise<Response> => {
    const context = contextOf(source, dependencies);
    if (context instanceof Response) return context;
    const ownerHash = readerOf(context, request, runId);
    if (ownerHash === null) return failure('NOT_FOUND');
    const after = cursorOf(request.url);
    if (after === null) return failure('INVALID_INPUT');
    const page = await current(
      context,
      ownerHash,
      (rule) => context.repository.readEvents(runId, ownerHash, after, rule),
      RATE_RULES.read,
    );
    if (page.outcome !== 'OK') return failure(page.outcome);
    const { run, events } = page.value;
    const nextAfter = events.at(-1)?.seq ?? after;
    return reply({ events, nextAfter, hasMore: nextAfter < run.latestSeq });
  };
}

export function handleCancel(source: EnvSource, dependencies: ApiDependencies) {
  return async (request: Request, runId: string): Promise<Response> => {
    const context = contextOf(source, dependencies);
    if (context instanceof Response) return context;
    const mutation = await readMutation(context, request, emptyBody);
    if (!mutation.ok) return mutation.response;
    const ownerHash = ownerOf(context, request);
    if (ownerHash === null || !UUID.test(runId)) return failure('NOT_FOUND');
    const refused = await limited(context, ownerHash, RATE_RULES.cancel);
    if (refused) return refused;
    const result = await context.repository.requestCancel(
      runId,
      ownerHash,
      nowIso(context),
      endingFor(runId, 0, 0, 'CANCELLED', 'CANCELLED', dependencies.now()),
    );
    if (!('status' in result)) return failure(result.outcome);
    const requested = result.status;
    if (result.outcome !== 'REQUESTED') return reply({ status: requested }, 202);
    // A run whose invocation is gone would otherwise never act on the request.
    const found = await readRun(context, runId, ownerHash, null);
    return reply({ status: found.outcome === 'OK' ? found.value.run.status : requested }, 202);
  };
}

const targetStatus = (code: FailureCode): string =>
  code === 'TARGET_UNSUPPORTED' ? UNAVAILABLE_TARGET : 'The target did not return a result.';

export function handleCompare(source: EnvSource, dependencies: ApiDependencies) {
  return async (request: Request, runId: string): Promise<Response> => {
    const context = contextOf(source, dependencies);
    if (context instanceof Response) return context;
    const mutation = await readMutation(context, request, compareBodySchema);
    if (!mutation.ok) return mutation.response;
    const ownerHash = ownerOf(context, request);
    if (ownerHash === null || !UUID.test(runId)) return failure('NOT_FOUND');
    const refused = await limited(context, ownerHash, RATE_RULES.compare);
    if (refused) return refused;
    const found = await readRun(context, runId, ownerHash, null);
    if (found.outcome !== 'OK') return failure(found.outcome);
    if (context.env.RUNS_PAUSED) return failure('NOT_READY');
    const { run } = found.value;
    const entry = registeredTargetAt(run.targetUrl);
    const checked = (entry ? inputSchemaFor(entry.domain) : experimentInputSchema).safeParse(mutation.body);
    if (!checked.success) return failure('INVALID_INPUT');
    const shared = {
      repository: context.repository,
      run,
      ownerHash,
      limits: {
        maxManual: run.limits?.manualComparisons ?? context.env.MAX_MANUAL_COMPARES,
        globalAttempts: context.env.GLOBAL_MAX_TARGET_ATTEMPTS,
        leaseTtlMs: COMPARE_LEASE_MS,
      },
      signal: AbortSignal.timeout(COMPARE_TIMEOUT_MS),
      now: () => dependencies.now(),
    };
    let result: CompareResult;
    if (entry) {
      result = await compareQuoteRun({
        ...shared,
        domain: entry.domain,
        input: checked.data,
        createBrowser: () => dependencies.quoteBrowser(entry, context.hosted, 'MANUAL'),
      });
    } else {
      let target: TargetRef;
      try {
        target = bindLegacyMartTarget(run.targetUrl, context.env.TARGET_PUBLIC_ORIGIN, context.hosted);
      } catch (error) {
        if (!(error instanceof BrowserFailure)) throw error;
        return failure('NOT_READY');
      }
      result = await compareRun({
        ...shared,
        input: pricingInput(checked.data),
        createBrowser: () => dependencies.browser(target, 'MANUAL'),
      });
    }
    if (result.outcome === 'COMPARED') {
      const { actualCents, predictedCents, match, observationId, differenceCents } = result;
      return reply({ actualCents, predictedCents, match, observationId, differenceCents });
    }
    if (result.outcome === 'TARGET_FAILED') {
      return reply(errorBody(result.code, targetStatus(result.code), false), 502);
    }
    switch (result.refusal) {
      case 'NO_MODEL':
      case 'NOT_TERMINAL':
        return failure('CONFLICT', { message: 'A finished run with a frozen model is needed.' });
      case 'BUSY':
        return failure('BUSY', { status: 409 });
      case 'QUOTA':
        return failure('BUDGET_EXCEEDED', { message: 'No manual comparison is left for this run.' });
      case 'TARGET_CAP':
        return failure('BUDGET_EXCEEDED');
      case 'PAUSED':
        return failure('NOT_READY');
      default:
        return failure(result.refusal);
    }
  };
}

export function handleExport(source: EnvSource, dependencies: ApiDependencies) {
  return async (request: Request, runId: string): Promise<Response> => {
    const context = contextOf(source, dependencies);
    if (context instanceof Response) return context;
    const ownerHash = readerOf(context, request, runId);
    if (ownerHash === null) return failure('NOT_FOUND');
    const found = await current(
      context,
      ownerHash,
      (rule) => context.repository.readEvidence(runId, ownerHash, rule),
      RATE_RULES.read,
    );
    if (found.outcome !== 'OK') return failure(found.outcome);
    const { run } = found.value;
    if (!isTerminalStatus(run.status)) {
      return failure('CONFLICT', { message: 'The run has not finished.' });
    }
    const entry = registeredTargetAt(run.targetUrl);
    const document = buildExport(found.value, publicUrl(context, run), dependencies.now(), entry?.domain);
    const body = JSON.stringify(document);
    // A last guard: nothing is known to put these into stored evidence.
    const token = entry ? '' : (run.targetUrl.split('/').at(-1) ?? '');
    if (Buffer.byteLength(body, 'utf8') > MAX_EXPORT_BYTES || holdsSecret(body, [token, ...serverSecrets(context.env)])) {
      dependencies.log(JSON.stringify({ event: 'export_refused' }));
      return failure('INTERNAL');
    }
    return reply(document, 200, { 'content-disposition': `attachment; filename="rulezero-run-${runId}.json"` });
  };
}
