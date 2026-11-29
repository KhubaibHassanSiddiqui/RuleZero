// TEST ONLY. A general-language run over scripted model replies behind the real adapter, decision
// parser and ledger (emulated Redis), with whatever browser a test provides.
import { randomUUID } from 'node:crypto';
import { openPaidRun } from '../../src/server/application/budgeted-model';
import { createEventRecorder } from '../../src/server/application/run-events';
import { runQuoteInference, type QuoteRunDependencies } from '../../src/server/application/quote-run';
import { parseWebEnv } from '../../src/server/config/env';
import { paidPolicy } from '../../src/server/config/paid-policy';
import { createModelPort } from '../../src/server/infrastructure/model/litellm-gateway';
import { contestKeyPrefix, createRunLedger } from '../../src/server/infrastructure/redis/run-ledger';
import type { AgentRole } from '../../src/server/config/models';
import { memoryRedis } from './memory-redis';
import { reply, scriptedTransport, type Scripts, type SeenRequest } from './scripted-agents';
import { fakeWebEnv } from './web-env';

const { runner } = memoryRedis();

export const quoteBatch = (role: 'experiment' | 'adversarial', inputs: unknown[]) =>
  reply(role, 'propose_batch', { inputs });

/** Proposes one model, citing the first evidence row the request showed. */
export const quoteProposal = (request: SeenRequest, model: unknown) => {
  const first = /^(E\d+),/m.exec(request.text)?.[1] ?? 'E1';
  return reply('hypothesis', 'propose_models', { candidates: [{ model, evidenceIds: [first], limitations: [] }] });
};

export async function runQuoteHarness(
  scripts: Omit<Scripts, 'discovery'>,
  options: Pick<QuoteRunDependencies, 'domain' | 'labels' | 'createBrowser'> & Partial<QuoteRunDependencies>,
) {
  const env = parseWebEnv(
    fakeWebEnv({
      RUNS_PAUSED: 'false',
      BUDGET_ENFORCEMENT_MODE: 'conservative-call-cap',
      GLOBAL_MAX_MODEL_CALLS: '178',
      DEV_MAX_MODEL_CALLS: '58',
      JUDGING_MAX_MODEL_CALLS: '120',
    }),
  );
  if (!env.ok) throw new Error(env.invalid.join());
  const policy = paidPolicy(env.config);
  if (!policy.ok) throw new Error(policy.blockers.join());
  const runId = randomUUID();
  const ledger = createRunLedger(runner, contestKeyPrefix(`test-${runId}`));
  const requests: SeenRequest[] = [];
  const model = createModelPort(
    scriptedTransport(
      { discovery: () => Promise.reject(new Error('no discovery call is made')), ...scripts },
      requests,
      new Map<AgentRole, number>(),
    ),
    { permits: ledger },
  );
  const opened = await openPaidRun({ runId, policy: policy.policy, ledger, model });
  if (!opened.ok) throw new Error(opened.refusal);
  const events = createEventRecorder({ runId, now: Date.now });
  const report = await runQuoteInference({
    model: opened.run,
    signal: new AbortController().signal,
    events,
    holdoutSeed: () => 'test-seed',
    ...options,
  });
  return { report, requests, events: events.events() };
}
