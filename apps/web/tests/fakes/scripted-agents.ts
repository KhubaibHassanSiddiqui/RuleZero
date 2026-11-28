// TEST ONLY. A scripted model transport behind the real adapter, budgeted model and ledger. The
// scripts see only the request they are sent, and work out their answers from it, so a value that
// never reached the context cannot reach the reply. Nothing here can be selected at run time: the
// only way to use it is to pass it in from a test.
import { randomUUID } from 'node:crypto';
import { openPaidRun, type PaidRun } from '../../src/server/application/budgeted-model';
import { createEventRecorder } from '../../src/server/application/run-events';
import {
  runInference,
  type OrchestratorDependencies,
  type RunReport,
} from '../../src/server/application/orchestrator';
import { parseWebEnv } from '../../src/server/config/env';
import { requestBytes, type AgentRole, type CompletionParams } from '../../src/server/config/models';
import { paidPolicy } from '../../src/server/config/paid-policy';
import { createModelPort, type CreateCompletion } from '../../src/server/infrastructure/model/litellm-gateway';
import { contestKeyPrefix, createRunLedger } from '../../src/server/infrastructure/redis/run-ledger';
import { memoryRedis } from './memory-redis';
import { fakeWebEnv } from './web-env';

export interface Row {
  id: string;
  amountCents: number;
  membership: string;
  region: string;
  weekend: boolean;
  priceCents: number;
}

export interface Mismatch extends Row {
  predictedCents: number;
}

export interface SeenRequest {
  role: AgentRole;
  /** 1 for the first request of this role. */
  turn: number;
  params: CompletionParams;
  text: string;
  rows: Row[];
  counterexamples: Mismatch[];
}

const EVIDENCE_LINE = /^(E\d+),(\d+),(standard|gold),(domestic|international),([01]),(\d+)$/;
const MISMATCH_LINE = /^(E\d+),(\d+),(\d+)$/;

export function readRequest(params: CompletionParams, turns: Map<AgentRole, number>): SeenRequest {
  const system = params.messages[0]?.content ?? '';
  const text = params.messages[1]?.content ?? '';
  const role = /^Role: (discovery|experiment|hypothesis|adversarial)\./m.exec(system)?.[1] as AgentRole | undefined;
  if (!role) throw new Error('request names no role');
  const turn = (turns.get(role) ?? 0) + 1;
  turns.set(role, turn);
  const rows: Row[] = [];
  const counterexamples: Mismatch[] = [];
  for (const line of text.split('\n')) {
    const row = EVIDENCE_LINE.exec(line);
    if (row) {
      rows.push({
        id: row[1] ?? '',
        amountCents: Number(row[2]),
        membership: row[3] ?? '',
        region: row[4] ?? '',
        weekend: row[5] === '1',
        priceCents: Number(row[6]),
      });
    }
    const mismatch = MISMATCH_LINE.exec(line);
    const base = mismatch && rows.find((entry) => entry.id === mismatch[1]);
    if (mismatch && base) {
      counterexamples.push({ ...base, predictedCents: Number(mismatch[2]), priceCents: Number(mismatch[3]) });
    }
  }
  return { role, turn, params, text, rows, counterexamples };
}

export interface ScriptedReply {
  content: string;
  finishReason?: string;
  /** `null` leaves usage out of the reply. */
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null;
}

export type Script = (request: SeenRequest) => string | ScriptedReply | Promise<string | ScriptedReply>;
export type Scripts = Record<AgentRole, Script>;

export const reply = (role: AgentRole, action: string, args: unknown, purpose = `${role} step`): string =>
  JSON.stringify({ role, action, purpose, args });

export const order = (dollars: number, membership = 'standard', region = 'domestic', weekend = false) => ({
  amountCents: dollars * 100,
  membership,
  region,
  weekend,
});

export const batch = (role: AgentRole, inputs: ReturnType<typeof order>[]) => reply(role, 'propose_batch', { inputs });

/** Maps by control type and option values, which is all the discovery context offers. */
export const mapControls = ({ text }: SeenRequest): string => {
  const line = text.split('\n').find((entry) => entry.startsWith('{"fields"')) ?? '';
  const ui = JSON.parse(line) as {
    fields: { id: string; type: string; options: string[] }[];
    actions: { id: string }[];
    outputs: { id: string }[];
  };
  const field = (match: (entry: { type: string; options: string[] }) => boolean) => ui.fields.find(match)?.id ?? '';
  return reply('discovery', 'select_mapping', {
    mapping: {
      amountCents: field((f) => f.type === 'number'),
      membership: field((f) => f.options.includes('gold')),
      region: field((f) => f.options.includes('domestic')),
      weekend: field((f) => f.type === 'checkbox'),
      actionId: ui.actions[0]?.id,
      outputId: ui.outputs[0]?.id,
    },
  });
};

export const propose = (models: unknown[], evidenceIds: string[]): string =>
  reply('hypothesis', 'propose_models', {
    candidates: models.map((model) => ({ model, evidenceIds, limitations: ['scripted'] })),
  });

export const ruleModel = (goldBps: number | null, surchargeCents: number | null) => ({
  schemaVersion: 1,
  discountRules:
    goldBps === null
      ? []
      : [{ id: 'tier', when: [{ field: 'membership', op: 'eq', value: 'gold' }], discountBps: goldBps }],
  surchargeRules:
    surchargeCents === null
      ? []
      : [{ id: 'dest', when: [{ field: 'region', op: 'eq', value: 'international' }], surchargeCents }],
  discountCapBps: null,
});

/** The gold discount as the domestic gold rows show it. */
export function inferGoldBps(rows: Row[]): number {
  const row = rows.find((entry) => entry.membership === 'gold' && entry.region === 'domestic');
  if (!row) throw new Error('no domestic gold row in context');
  return Math.round((1 - row.priceCents / row.amountCents) * 10_000);
}

/**
 * The story the loop must be able to tell: the first experiments never ship abroad, so the first
 * model has no surcharge and fits them all; the challenge ships abroad; the revision takes the
 * surcharge from the counterexamples it is handed.
 */
export const falsifyAndRevise: Scripts = {
  discovery: mapControls,
  experiment: ({ turn }) =>
    turn === 1
      ? batch('experiment', [
          order(100),
          order(200, 'gold'),
          order(300, 'standard', 'domestic', true),
          order(400, 'gold', 'domestic', true),
          order(50, 'gold'),
        ])
      : batch('experiment', [order(120, 'gold', 'international'), order(260)]),
  hypothesis: ({ rows, counterexamples }) => {
    const extra = counterexamples.map((entry) => entry.priceCents - entry.predictedCents);
    const surcharge = extra.length > 0 ? Math.max(...extra) : null;
    const cited = (counterexamples.length > 0 ? counterexamples : rows).slice(0, 5).map((entry) => entry.id);
    return propose([ruleModel(inferGoldBps(rows), surcharge)], cited);
  },
  adversarial: ({ turn }) =>
    batch(
      'adversarial',
      turn === 1
        ? [order(150, 'standard', 'international'), order(350, 'gold', 'international', true)]
        : [order(77, 'gold', 'international'), order(488, 'standard', 'international', true)],
    ),
};

/** The gateway as the real adapter sees it. An abort while a script is pending rejects, as a fetch would. */
export function scriptedTransport(
  scripts: Scripts,
  requests: SeenRequest[],
  turns: Map<AgentRole, number> = new Map(),
  headers: Record<string, string> = {},
): CreateCompletion {
  return async (params, signal) => {
    const request = readRequest(params, turns);
    requests.push(request);
    const aborted = new Promise<never>((_, reject) => {
      const stop = () => {
        reject(new Error('aborted'));
      };
      if (signal.aborted) stop();
      else signal.addEventListener('abort', stop, { once: true });
    });
    const scripted = await Promise.race([Promise.resolve(scripts[request.role](request)), aborted]);
    const answer: ScriptedReply = typeof scripted === 'string' ? { content: scripted } : scripted;
    const prompt = Math.ceil(requestBytes(params) / 4);
    const completion = Math.min(params.max_tokens, Math.ceil(answer.content.length / 3));
    const usage =
      answer.usage === undefined
        ? { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion }
        : answer.usage;
    return new Response(
      JSON.stringify({
        choices: [{ finish_reason: answer.finishReason ?? 'stop', message: { content: answer.content } }],
        ...(usage === null ? {} : { usage }),
      }),
      { headers },
    );
  };
}

export interface HarnessOptions {
  scripts: Scripts;
  createBrowser: OrchestratorDependencies['createBrowser'];
  env?: Record<string, string>;
  overrides?: Partial<OrchestratorDependencies>;
}

export interface HarnessResult {
  report: RunReport;
  requests: SeenRequest[];
  paid: PaidRun;
  /** The ledger's own record of the run, read before finalization. */
  ledger: { usedCalls: number; tokens: number };
}

/** One emulator for the file; each run has its own key namespace. */
const { redis, runner } = memoryRedis();

export async function runHarness(options: HarnessOptions): Promise<HarnessResult> {
  const env = parseWebEnv(
    fakeWebEnv({
      RUNS_PAUSED: 'false',
      BUDGET_ENFORCEMENT_MODE: 'conservative-call-cap',
      GLOBAL_MAX_MODEL_CALLS: '178',
      DEV_MAX_MODEL_CALLS: '58',
      JUDGING_MAX_MODEL_CALLS: '120',
      ...options.env,
    }),
  );
  if (!env.ok) throw new Error(env.invalid.join());
  const policy = paidPolicy(env.config);
  if (!policy.ok) throw new Error(policy.blockers.join());

  const runId = randomUUID();
  const ledger = createRunLedger(runner, contestKeyPrefix(`test-${runId}`));
  const requests: SeenRequest[] = [];
  const turns = new Map<AgentRole, number>();
  const model = createModelPort(scriptedTransport(options.scripts, requests, turns), { permits: ledger });
  const opened = await openPaidRun({ runId, policy: policy.policy, ledger, model });
  if (!opened.ok) throw new Error(opened.refusal);

  const report = await runInference({
    runId,
    model: opened.run,
    createBrowser: options.createBrowser,
    signal: new AbortController().signal,
    events: createEventRecorder({ runId, now: Date.now }),
    holdoutSeed: () => 'test-seed',
    ...options.overrides,
  });
  const read = async (field: string) => Number((await redis.hget(ledger.keys.run(runId), field)) ?? 0);
  return {
    report,
    requests,
    paid: opened.run,
    ledger: { usedCalls: await read('used_calls'), tokens: await read('tokens') },
  };
}
