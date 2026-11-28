// TEMPORARY owner-only entry point for the one approved live run (IMPLEMENTATION_STATUS.md,
// checkpoint C). Remove this folder and its route before public release.
//
// Closed unless both OWNER_RUN_* values are well formed, runs are paused and the caller presents
// the token. The challenge URL arrives in the request body and never leaves: it is not logged,
// returned or shown to a model.
import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { openPaidRun } from '../../application/budgeted-model';
import { DEFAULT_RUN_LIMITS, runInference, type RunReport } from '../../application/orchestrator';
import { createEventRecorder } from '../../application/run-events';
import {
  HAIKU_ALIAS,
  parseOwnerRunEnv,
  parseWebEnv,
  SONNET_ALIAS,
  type EnvSource,
  type OwnerRunApproval,
  type WebEnv,
} from '../../config/env';
import { ownerRunPolicy, type PaidPolicy } from '../../config/paid-policy';
import { bindLegacyMartTarget } from '../../config/targets';
import { BrowserFailure } from '../../domain/experiment/failures';
import type { ObservationPhase } from '../../domain/experiment/observation';
import type { BrowserPort } from '../../ports/browser';
import type { ModelPort, PermitRedeemer } from '../../ports/model';
import type { ScriptRunner, StorageReader } from '../../ports/script-runner';
import type { TargetRef } from '../browser/target';
import { contestKeyPrefix, createRunLedger } from '../redis/run-ledger';

export interface OwnerRunDependencies {
  storage(env: WebEnv): { runner: ScriptRunner; reader: StorageReader };
  model(env: WebEnv, permits: PermitRedeemer): ModelPort;
  listModels(env: WebEnv, signal: AbortSignal): Promise<string[]>;
  browser(target: TargetRef, phase: ObservationPhase): BrowserPort;
  log(line: string): void;
}

const MAX_BODY_CHARS = 16_384;
const PREFLIGHT_MS = 60_000;
const HEADERS = { 'cache-control': 'no-store' };
/** Shorter values would match by chance; every real secret is far longer. */
const MIN_SECRET_CHARS = 12;

const challengeUrl = z.string().min(1).max(512);
const requestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('preflight'), challengeUrl }),
  z.strictObject({ action: z.literal('run'), challengeUrl }),
  z.strictObject({ action: z.literal('cancel') }),
]);

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

const isBearer = (authorization: string | null, token: string): boolean =>
  authorization !== null && timingSafeEqual(digest(authorization), digest(`Bearer ${token}`));

const reply = (body: unknown, status = 200): Response => Response.json(body, { status, headers: HEADERS });

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    // Malformed JSON is simply invalid input.
    return undefined;
  }
}

const ledgerFor = (env: WebEnv, runner: ScriptRunner) =>
  createRunLedger(runner, contestKeyPrefix(env.CONTEST_NAMESPACE));

/** The run needs more time than the part kept back for verification. */
const usableDuration = (policy: PaidPolicy): boolean => policy.durationMs > DEFAULT_RUN_LIMITS.verificationReserveMs;

/** Whether admission would be accepted now, from plain reads. No counter value is returned. */
async function storageChecks(reader: StorageReader, env: WebEnv, runner: ScriptRunner, policy: PaidPolicy, runId: string) {
  const { keys } = ledgerFor(env, runner);
  const counter = async (field: string) => Number((await reader.hget(keys.budget, field)) ?? 0);
  const { envelope, limits, phase } = policy;
  const fits = async (kind: 'calls' | 'cost', add: number, phaseCap: number, globalCap: number) =>
    (await counter(`${kind}_${phase}`)) + add <= phaseCap && (await counter(`${kind}_total`)) + add <= globalCap;
  return {
    pauseFlagClear: String(await reader.get(keys.paused)) !== '1',
    noActiveLease: !(await reader.exists(keys.active)),
    approvalUnused: !(await reader.exists(keys.ownerClaim(runId))) && !(await reader.exists(keys.run(runId))),
    envelopeFits:
      (await fits('calls', envelope.calls, limits.phaseCalls, limits.globalCalls)) &&
      (await fits('cost', envelope.costMicroUsd, limits.phaseCostMicroUsd, limits.globalCostMicroUsd)),
  };
}

/** Everything that can be checked without a completion and without consuming the approval. */
async function preflight(
  env: WebEnv,
  approval: OwnerRunApproval,
  target: TargetRef,
  source: EnvSource,
  signal: AbortSignal,
  dependencies: OwnerRunDependencies,
) {
  const built = ownerRunPolicy(env, approval);
  const blockers = built.ok ? [] : built.blockers;

  let gatewayListsBothModels = false;
  try {
    const ids = await dependencies.listModels(env, signal);
    gatewayListsBothModels = ids.includes(SONNET_ALIAS) && ids.includes(HAIKU_ALIAS);
  } catch {
    // The provider's error text is neither returned nor logged: the check simply fails.
  }

  let storage = {
    storageReachable: false,
    pauseFlagClear: false,
    noActiveLease: false,
    approvalUnused: false,
    envelopeFits: false,
  };
  if (built.ok) {
    try {
      const { reader, runner } = dependencies.storage(env);
      storage = { storageReachable: true, ...(await storageChecks(reader, env, runner, built.policy, approval.runId)) };
    } catch {
      // Unreachable storage fails every storage check.
    }
  }

  let controls: { fields: number; actions: number; outputs: number } | null = null;
  let targetCode: string | null = null;
  const session = dependencies.browser(target, 'TRAIN');
  try {
    // Inspection only: nothing is filled in or submitted.
    const snapshot = await session.inspect(signal);
    controls = {
      fields: snapshot.fields.length,
      actions: snapshot.actions.length,
      outputs: snapshot.outputs.length,
    };
  } catch (error) {
    targetCode = error instanceof BrowserFailure ? error.code : 'INTERNAL';
  } finally {
    await session.close();
  }

  const checks = {
    policy: built.ok && usableDuration(built.policy),
    gatewayListsBothModels,
    ...storage,
    targetInspected: controls !== null,
    diagnosticsDisabled: !source['SPIKE_TOKEN'],
  };
  return { ready: Object.values(checks).every(Boolean), checks, blockers, controls, targetCode };
}

export async function handleOwnerRun(
  request: Request,
  source: EnvSource,
  dependencies: OwnerRunDependencies,
): Promise<Response> {
  const closed = () => new Response(null, { status: 404 });
  const approval = parseOwnerRunEnv(source);
  if (!approval || source['RUNS_PAUSED'] === 'false') return closed();
  if (!isBearer(request.headers.get('authorization'), approval.token)) return closed();

  const parsedEnv = parseWebEnv(source);
  if (!parsedEnv.ok) return reply({ code: 'NOT_READY', invalid: parsedEnv.invalid }, 503);
  const env = parsedEnv.config;
  if (!env.RUNS_PAUSED) return closed();

  const parsed = requestSchema.safeParse(await readBody(request));
  if (!parsed.success) return reply({ code: 'INVALID_INPUT' }, 400);
  const input = parsed.data;

  const startedAt = Date.now();
  /** Actions, codes and counts only: never the body, an address, a token, a cost or reply text. */
  const log = (outcome: string, detail: Record<string, string | number | null> = {}) => {
    dependencies.log(
      JSON.stringify({
        event: 'owner_run',
        action: input.action,
        outcome,
        totalMs: Date.now() - startedAt,
        ...detail,
      }),
    );
  };

  if (input.action === 'cancel') {
    const outcome = await ledgerFor(env, dependencies.storage(env).runner).cancel(approval.runId);
    log(outcome);
    return reply({ outcome });
  }

  let target: TargetRef;
  try {
    target = bindLegacyMartTarget(input.challengeUrl, env.TARGET_PUBLIC_ORIGIN, Boolean(source['VERCEL_ENV']));
  } catch (error) {
    if (!(error instanceof BrowserFailure)) throw error;
    log(error.code);
    return reply({ code: error.code }, 400);
  }

  if (input.action === 'preflight') {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(PREFLIGHT_MS)]);
    const result = await preflight(env, approval, target, source, signal, dependencies);
    log(result.ready ? 'ready' : 'not_ready');
    return reply(result);
  }

  const built = ownerRunPolicy(env, approval);
  if (!built.ok || !usableDuration(built.policy)) {
    log('BLOCKED');
    return reply({ code: 'BLOCKED', blockers: built.ok ? ['MAX_RUN_DURATION_MS'] : built.blockers }, 409);
  }
  const { policy } = built;
  const ledger = ledgerFor(env, dependencies.storage(env).runner);
  const opened = await openPaidRun({
    runId: approval.runId,
    policy,
    ledger,
    model: dependencies.model(env, ledger),
  });
  if (!opened.ok) {
    log(opened.refusal);
    return reply({ code: opened.refusal }, 409);
  }

  let report: RunReport | null = null;
  let defect: string | null = null;
  try {
    report = await runInference({
      runId: approval.runId,
      model: opened.run,
      createBrowser: (phase) => dependencies.browser(target, phase),
      signal: request.signal,
      events: createEventRecorder({ runId: approval.runId, now: Date.now }),
      holdoutSeed: () => randomBytes(32).toString('hex'),
      limits: {
        durationMs: policy.durationMs,
        maxModelCalls: policy.envelope.calls,
        maxTokens: policy.envelope.tokens,
      },
    });
  } catch (error) {
    // The class name only: a message can contain the challenge URL.
    defect = error instanceof Error ? error.name : 'unknown';
  }
  const finalize = await opened.run.finalize();

  if (!report) {
    log('INTERNAL', { errorName: defect, finalize });
    return reply({ code: 'INTERNAL', finalize }, 500);
  }

  const holdout = report.verification?.summary;
  // Kept in the platform log so that a lost reply still leaves the outline of the run.
  log('completed', {
    status: report.status,
    errorCode: report.errorCode,
    calls: report.dispatches.length,
    tokensCharged: report.tokensCharged,
    modelHash: report.frozen?.modelHash ?? null,
    holdoutAttempted: holdout?.attempted ?? null,
    holdoutValid: holdout?.valid ?? null,
    holdoutPassed: holdout?.passed ?? null,
    finalize,
  });

  const body = {
    report,
    run: { phase: policy.phase, mode: policy.mode, envelope: policy.envelope, durationMs: policy.durationMs },
    ledger: { finalize },
  };
  // A last guard. Nothing is known to put these in a report; if something did, none of it leaves.
  const serialized = JSON.stringify(body);
  const secrets = [
    new URL(target.pageUrl).pathname.split('/').at(-1) ?? '',
    approval.token,
    env.LITELLM_API_KEY,
    env.UPSTASH_REDIS_REST_TOKEN,
  ];
  if (secrets.some((secret) => secret.length >= MIN_SECRET_CHARS && serialized.includes(secret))) {
    log('LEAK_GUARD');
    return reply({ code: 'LEAK_GUARD', finalize }, 500);
  }
  return reply(body);
}
