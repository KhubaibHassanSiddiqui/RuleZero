// One agent decision at a time: check the budget, build the context, dispatch through the budgeted
// model, validate, and ask for a malformed reply again at most once per step. A transport failure is
// never retried: the dispatch may have been billed.
import {
  describeReply,
  isRepairable,
  parseDecision,
  type AnyDecision,
  type Decision,
  type ReplyShape,
} from '../agents/decision';
import { cleanText, type BuiltContext } from '../agents/context';
import {
  completionParams,
  INPUT_TOKEN_OVERHEAD,
  MODEL_ROUTES,
  requestBytes,
  type AgentRole,
  type ModelAlias,
} from '../config/models';
import type { LedgerOutcome } from '../ports/budget';
import type { GatewayCost, ModelFailureCode, ModelUsage } from '../ports/model';
import { reportedTokens, type AgentModel } from './budgeted-model';
import type { EventRecorder } from './run-events';

/** For planning only: the request size assumed for a call whose context is not built yet. */
const PLANNED_REQUEST_BYTES = 6_000;
/** An estimate, never reported as usage. Live run 1 measured about 3 request bytes per input token. */
const ESTIMATED_BYTES_PER_TOKEN = 3;

/** Owner-approved: one repair for each agent step, within this and every other run limit. */
export const MAX_REPAIRS_PER_RUN = 2;

export interface DispatchRecord {
  readonly correlationId: string;
  readonly role: AgentRole;
  readonly alias: ModelAlias;
  readonly durationMs: number;
  readonly requestBytes: number;
  /** From the byte length. Not a measurement. */
  readonly estimatedInputTokens: number;
  readonly tokenBound: number;
  /** As the gateway reported it; null values are unknown. */
  readonly usage: ModelUsage;
  readonly usageComplete: boolean;
  /** Part of the completion tokens that the gateway reports as reasoning; null when not reported. */
  readonly reasoningTokens: number | null;
  readonly cost: GatewayCost | null;
  readonly finishReason: string | null;
  readonly outcome: 'OK' | ModelFailureCode;
  readonly settlement: LedgerOutcome;
  readonly repair: boolean;
  /** Why a received reply was not acted on, or null. */
  readonly rejection: string | null;
  /** The shape of a rejected reply. Null when it was accepted or its text never arrived. */
  readonly rejectedReply: ReplyShape | null;
  readonly rowsShown: number;
  readonly rowsLeftOut: number;
}

export type Acceptance<T> = { ok: true; value: T } | { ok: false; code: string };

export type StepResult<R extends AgentRole, T> =
  | { ok: true; value: T; decision: Decision<R>; correlationId: string }
  /** `stop`: no further model call may be made in this run. */
  | { ok: false; code: string; stop: boolean };

export interface AgentSessionOptions {
  readonly model: AgentModel;
  readonly events: EventRecorder;
  readonly maxCalls: number;
  readonly maxTokens: number;
  /** Reply schemas of another rule language; the first language's when absent. */
  readonly replySchemas?: Parameters<typeof parseDecision>[3];
}

export function createAgentSession(options: AgentSessionOptions) {
  const { model, events, maxCalls, maxTokens } = options;
  const dispatches: DispatchRecord[] = [];
  let tokensCharged = 0;
  let largestRequest = 0;
  let repairs = 0;
  let halted: string | null = null;

  const plannedBound = (role: AgentRole): number =>
    Math.max(largestRequest, PLANNED_REQUEST_BYTES) + INPUT_TOKEN_OVERHEAD + MODEL_ROUTES[role].maxOutputTokens;

  /** A sum is given only when every dispatch reported that part. */
  const total = (read: (record: DispatchRecord) => number | null): number | null =>
    dispatches.reduce<number | null>((sum, record) => {
      const value = read(record);
      return sum === null || value === null ? null : sum + value;
    }, 0);

  const usage = () => {
    const costMicrousd = dispatches.length === 0 ? null : total((r) => r.cost?.microUsd ?? null);
    return {
      calls: dispatches.length,
      inputTokens: total((r) => r.usage.promptTokens),
      outputTokens: total((r) => r.usage.completionTokens),
      totalTokens: total((r) => r.usage.totalTokens),
      costMicrousd,
      costSource: costMicrousd === null ? ('unknown' as const) : ('provider' as const),
    };
  };

  const record = (entry: DispatchRecord) => {
    dispatches.push(entry);
    events.emit('usage_updated', usage());
  };

  async function ask<R extends AgentRole, T>(step: {
    role: R;
    build: (repair?: string) => BuiltContext | null;
    accept: (decision: Decision<R>) => Promise<Acceptance<T>> | Acceptance<T>;
    signal: AbortSignal;
    /** Further condition on a repair, for a step that must not use up what later steps need. */
    mayRepair?: () => boolean;
  }): Promise<StepResult<R, T>> {
    const { role, signal } = step;
    const fail = (code: string, stop: boolean): StepResult<R, T> => ({ ok: false, code, stop });
    let repairNote: string | undefined;
    for (;;) {
      if (halted !== null) return fail(halted, true);
      const context = step.build(repairNote);
      if (!context) return fail('CONTEXT_TOO_LARGE', false);
      // Checked here as well as by the ledger, so an impossible call is never even reserved.
      if (dispatches.length >= maxCalls) return fail('BUDGET_EXCEEDED', true);
      const bytes = requestBytes(completionParams(role, context.messages));
      if (tokensCharged + bytes + INPUT_TOKEN_OVERHEAD + MODEL_ROUTES[role].maxOutputTokens > maxTokens) {
        return fail('BUDGET_EXCEEDED', true);
      }

      const call = await model.complete(role, context.messages, signal);
      if (call.status === 'REFUSED') {
        halted = call.refusal;
        return fail(call.refusal, true);
      }
      const { result, tokenBound, settlement } = call;
      largestRequest = Math.max(largestRequest, call.requestBytes);
      const tokens = result.usageComplete ? reportedTokens(result.usage) : null;
      tokensCharged += tokens ?? tokenBound;
      // The reply already received is still usable; nothing more is sent.
      if (settlement !== 'OK') halted = `SETTLEMENT_${settlement}`;
      else if (tokensCharged > maxTokens) halted = 'BUDGET_EXCEEDED';

      const entry = {
        correlationId: result.correlationId,
        role,
        alias: result.alias,
        durationMs: result.durationMs,
        requestBytes: call.requestBytes,
        estimatedInputTokens: Math.ceil(call.requestBytes / ESTIMATED_BYTES_PER_TOKEN),
        tokenBound,
        usage: result.usage,
        usageComplete: result.usageComplete,
        reasoningTokens: result.reasoningTokens,
        cost: result.cost,
        finishReason: result.finishReason,
        outcome: result.ok ? ('OK' as const) : result.code,
        settlement,
        repair: repairNote !== undefined,
        rowsShown: context.rowsShown,
        rowsLeftOut: context.rowsLeftOut,
      };

      let rejection: string;
      let repairable: boolean;
      let rejectedReply: ReplyShape | null = null;
      if (!result.ok) {
        rejection = result.code;
        rejectedReply = result.replyOutline ? { ...result.replyOutline, issues: [] } : null;
        // Only a reply that certainly arrived, but was incomplete or empty, may be asked for again.
        repairable = result.code === 'MODEL_TRUNCATED' || result.detail === 'EMPTY';
        if (!repairable) {
          record({ ...entry, rejection, rejectedReply });
          halted ??= result.code;
          events.emit('warning', { code: result.code, message: `${role} call failed; no further model calls` });
          return fail(result.code, true);
        }
      } else {
        const parsed = parseDecision(role, result.text, context.aliases, options.replySchemas);
        if (!parsed.ok) {
          rejection = parsed.code;
          repairable = isRepairable(parsed.code);
          rejectedReply = describeReply(result.text, parsed.issues);
        } else {
          const decision = parsed.decision as AnyDecision;
          const summary = cleanText(decision.purpose, 200) || 'no summary';
          const announce = () => {
            events.emit('agent_decision', {
              role,
              action: decision.action,
              summary,
              correlationId: result.correlationId,
              modelAlias: result.alias,
            });
          };
          if (decision.action === 'unsupported') {
            record({ ...entry, rejection: null, rejectedReply });
            announce();
            return fail('AGENT_UNSUPPORTED', false);
          }
          const accepted = await step.accept(parsed.decision);
          if (accepted.ok) {
            record({ ...entry, rejection: null, rejectedReply });
            announce();
            return { ok: true, value: accepted.value, decision: parsed.decision, correlationId: result.correlationId };
          }
          rejection = accepted.code;
          repairable = true;
          rejectedReply = describeReply(result.text);
        }
      }

      record({ ...entry, rejection, rejectedReply });
      events.emit('warning', { code: rejection.slice(0, 80), message: `${role} reply rejected` });
      const repairedAlready = repairNote !== undefined;
      if (!repairable || repairedAlready || repairs >= MAX_REPAIRS_PER_RUN || signal.aborted) {
        return fail(rejection, false);
      }
      if (step.mayRepair && !step.mayRepair()) return fail(rejection, false);
      repairs += 1;
      repairNote = rejection;
    }
  }

  return {
    ask,
    usage,
    dispatches: (): readonly DispatchRecord[] => [...dispatches],
    get callsLeft() {
      return halted === null ? maxCalls - dispatches.length : 0;
    },
    get tokensCharged() {
      return tokensCharged;
    },
    /** Whether all of these calls still fit, at planned sizes. A heuristic; the ledger decides. */
    canPlan(roles: readonly AgentRole[]): boolean {
      const tokens = roles.reduce((sum, role) => sum + plannedBound(role), 0);
      return halted === null && dispatches.length + roles.length <= maxCalls && tokensCharged + tokens <= maxTokens;
    },
  };
}

export type AgentSession = ReturnType<typeof createAgentSession>;
