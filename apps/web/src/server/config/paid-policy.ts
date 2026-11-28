// What one paid run may use, derived from server configuration. Schema ceilings never raise the
// runtime limits below. Incomplete configuration, or a paused deployment, yields no policy at all.
import type { BudgetPhase, ContestLimits, RunEnvelope } from '../ports/budget';
import type { ModelUsage } from '../ports/model';
import { HAIKU_ALIAS, paidRunBlockers, SONNET_ALIAS, usdToMicroUsd, type OwnerRunApproval, type WebEnv } from './env';
import { INPUT_TOKEN_OVERHEAD, MAX_REQUEST_BYTES, MODEL_ROUTES, type ModelAlias } from './models';

export const MAX_PAID_CALLS_PER_RUN = 12;
export const MAX_REPORTED_TOKENS_PER_RUN = 40_000;
export const MAX_DISPATCHES_PER_MINUTE = 45;
export const MAX_RUN_DURATION = 180_000;

export interface PaidPolicy {
  readonly phase: BudgetPhase;
  readonly mode: 'verified-price' | 'conservative-call-cap';
  readonly limits: ContestLimits;
  readonly envelope: RunEnvelope;
  readonly leaseTtlMs: number;
  readonly durationMs: number;
  readonly recordTtlSeconds: number;
  /** Set only by the owner exception: this policy then admits that run ID, once, ever. */
  readonly oneTimeRunId: string | null;
  /** Cost to hold before a dispatch. Zero in call-cap mode, where cost is unknown. */
  reserveCost(alias: ModelAlias, inputTokenBound: number, outputTokenBound: number): number;
  /** Cost of reported usage at verified rates; null when it cannot be established. */
  settledCost(alias: ModelAlias, usage: ModelUsage): number | null;
}

export type PaidPolicyResult = { ok: true; policy: PaidPolicy } | { ok: false; blockers: string[] };

const PER_MILLION = 1_000_000n;

interface Rate {
  readonly input: bigint;
  readonly output: bigint;
}

/** Rates are micro-USD per million tokens. Rounded up, in integers. */
function priceMicroUsd(rate: Rate, inputTokens: number, outputTokens: number): number {
  const total = BigInt(inputTokens) * rate.input + BigInt(outputTokens) * rate.output;
  return Number((total + PER_MILLION - 1n) / PER_MILLION);
}

function verifiedRates(env: WebEnv): Record<ModelAlias, Rate> | null {
  const read = (text: string | undefined) => {
    const micro = text === undefined ? undefined : usdToMicroUsd(text);
    // A zero price would make every cost cap meaningless.
    return micro === undefined || micro === 0 ? null : BigInt(micro);
  };
  const sonnetIn = read(env.SONNET_INPUT_USD_PER_MILLION);
  const sonnetOut = read(env.SONNET_OUTPUT_USD_PER_MILLION);
  const haikuIn = read(env.HAIKU_INPUT_USD_PER_MILLION);
  const haikuOut = read(env.HAIKU_OUTPUT_USD_PER_MILLION);
  if (sonnetIn === null || sonnetOut === null || haikuIn === null || haikuOut === null) return null;
  return { [SONNET_ALIAS]: { input: sonnetIn, output: sonnetOut }, [HAIKU_ALIAS]: { input: haikuIn, output: haikuOut } };
}

export function paidPolicy(env: WebEnv): PaidPolicyResult {
  return buildPolicy(env, paidRunBlockers(env), null);
}

/**
 * The only exception to `RUNS_PAUSED`, for the temporary owner entry point alone. It removes that
 * one blocker and nothing else, in the development phase only, for one admission of the approved
 * run ID. The ledger's Redis pause flag and every other ledger check still apply.
 */
export function ownerRunPolicy(env: WebEnv, approval: OwnerRunApproval): PaidPolicyResult {
  const blockers = paidRunBlockers(env).filter((blocker) => blocker !== 'RUNS_PAUSED');
  // The exception exists for a paused deployment; anywhere else it is a configuration mistake.
  if (!env.RUNS_PAUSED) blockers.push('owner run needs RUNS_PAUSED=true');
  if (env.BUDGET_PHASE !== 'development') blockers.push('owner run needs the development phase');
  return buildPolicy(env, blockers, approval.runId);
}

function buildPolicy(env: WebEnv, blockers: string[], oneTimeRunId: string | null): PaidPolicyResult {
  const phaseCalls = env.BUDGET_PHASE === 'judging' ? env.JUDGING_MAX_MODEL_CALLS : env.DEV_MAX_MODEL_CALLS;
  const globalCalls = env.GLOBAL_MAX_MODEL_CALLS;
  const priced = env.BUDGET_ENFORCEMENT_MODE === 'verified-price';
  const rates = priced ? verifiedRates(env) : null;
  if (priced && !rates && blockers.length === 0) blockers.push('verified rates must be above zero');
  if (blockers.length > 0 || phaseCalls === undefined || globalCalls === undefined) return { ok: false, blockers };

  const reserveCost = (alias: ModelAlias, inputTokenBound: number, outputTokenBound: number) =>
    rates ? priceMicroUsd(rates[alias], inputTokenBound, outputTokenBound) : 0;
  const calls = Math.min(env.MAX_RUN_MODEL_CALLS, MAX_PAID_CALLS_PER_RUN);
  const durationMs = Math.min(env.MAX_RUN_DURATION_MS, MAX_RUN_DURATION);
  const worstCall = Math.max(
    ...Object.values(MODEL_ROUTES).map((route) =>
      reserveCost(route.alias, MAX_REQUEST_BYTES + INPUT_TOKEN_OVERHEAD, route.maxOutputTokens),
    ),
  );

  return {
    ok: true,
    policy: {
      phase: env.BUDGET_PHASE,
      mode: env.BUDGET_ENFORCEMENT_MODE,
      limits: {
        phaseCalls,
        globalCalls,
        phaseCostMicroUsd: env.BUDGET_PHASE === 'judging' ? env.JUDGING_MAX_COST_USD : env.DEV_MAX_COST_USD,
        globalCostMicroUsd: env.CONTEST_LOCAL_MAX_COST_USD,
        requestsPerMinute: Math.min(env.MAX_GATEWAY_RPM, MAX_DISPATCHES_PER_MINUTE),
      },
      envelope: {
        calls,
        tokens: Math.min(env.MAX_RUN_TOKENS, MAX_REPORTED_TOKENS_PER_RUN),
        costMicroUsd: calls * worstCall,
      },
      leaseTtlMs: env.LEASE_TTL_SECONDS * 1000,
      durationMs,
      recordTtlSeconds: env.RETENTION_HOURS * 3600,
      oneTimeRunId,
      reserveCost,
      settledCost: (alias, usage) =>
        rates && usage.promptTokens !== null && usage.completionTokens !== null
          ? priceMicroUsd(rates[alias], usage.promptTokens, usage.completionTokens)
          : null,
    },
  };
}
