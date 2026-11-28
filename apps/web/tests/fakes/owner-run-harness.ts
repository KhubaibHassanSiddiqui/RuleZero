// TEST ONLY. The real owner-run handler over emulated Redis, a scripted gateway and an in-memory
// target. Only a test can pass these dependencies in: the route always uses the production ones.
import { randomBytes } from 'node:crypto';
import { handleOwnerRun, type OwnerRunDependencies } from '../../src/server/infrastructure/owner-run/handler';
import type { EnvSource } from '../../src/server/config/env';
import type { AgentRole } from '../../src/server/config/models';
import { createModelPort } from '../../src/server/infrastructure/model/litellm-gateway';
import { contestKeyPrefix, createRunLedger } from '../../src/server/infrastructure/redis/run-ledger';
import { memoryRedis } from './memory-redis';
import { falsifyAndRevise, readRequest, type Scripts, type SeenRequest } from './scripted-agents';
import { tableTarget, type TableTarget } from './table-browser';
import { fakeWebEnv } from './web-env';

const { redis, runner } = memoryRedis();
export { redis };

export const NAMESPACE = 'owner-run-test';
export const RUN_ID = '3f1c2a9e-8b47-4d16-a0c5-7e2f9b6d4a31';
/** Gateway-reported cost of every scripted reply, so that redaction has something to hide. */
export const COST_HEADER = '0.000777';

export const ledgerKeys = createRunLedger(runner, contestKeyPrefix(NAMESPACE)).keys;

export function ownerEnv(overrides: Record<string, string | undefined> = {}): EnvSource {
  return fakeWebEnv({
    CONTEST_NAMESPACE: NAMESPACE,
    RUNS_PAUSED: 'true',
    BUDGET_ENFORCEMENT_MODE: 'conservative-call-cap',
    GLOBAL_MAX_MODEL_CALLS: '178',
    DEV_MAX_MODEL_CALLS: '58',
    JUDGING_MAX_MODEL_CALLS: '120',
    OWNER_RUN_ID: RUN_ID,
    OWNER_RUN_TOKEN: randomBytes(32).toString('base64url'),
    ...overrides,
  });
}

export const challenge = () => {
  const token = `synthetic-${randomBytes(24).toString('base64url')}`;
  return { token, url: `http://localhost:3001/challenge/${token}` };
};

export interface Fakes {
  dependencies: OwnerRunDependencies;
  target: TableTarget;
  /** Completion requests that reached the transport. */
  completions: SeenRequest[];
  logs: string[];
  listed: number;
}

export function fakeDependencies(
  options: { scripts?: Partial<Scripts>; models?: string[]; target?: TableTarget } = {},
): Fakes {
  const scripts: Scripts = { ...falsifyAndRevise, ...options.scripts };
  const turns = new Map<AgentRole, number>();
  const fakes: Fakes = {
    target: options.target ?? tableTarget(),
    completions: [],
    logs: [],
    listed: 0,
    dependencies: {
      storage: () => ({
        runner,
        reader: {
          get: (key) => redis.get(key),
          hget: (key, field) => redis.hget(key, field),
          exists: async (key) => (await redis.exists(key)) > 0,
        },
      }),
      model: (_env, permits) =>
        createModelPort(
          async (params) => {
            const request = readRequest(params, turns);
            fakes.completions.push(request);
            const scripted = await scripts[request.role](request);
            const content = typeof scripted === 'string' ? scripted : scripted.content;
            return new Response(
              JSON.stringify({
                choices: [{ finish_reason: 'stop', message: { content } }],
                usage: { prompt_tokens: 500, completion_tokens: 100, total_tokens: 600 },
              }),
              { headers: { 'x-litellm-response-cost': COST_HEADER } },
            );
          },
          { permits },
        ),
      listModels: () => {
        fakes.listed += 1;
        return Promise.resolve(options.models ?? ['claude-sonnet-5-5', 'claude-haiku']);
      },
      browser: (_target, phase) => fakes.target.create(phase),
      log: (line) => {
        fakes.logs.push(line);
      },
    },
  };
  return fakes;
}

export function call(
  source: EnvSource,
  fakes: Fakes,
  body: unknown,
  authorization: string | null = `Bearer ${source['OWNER_RUN_TOKEN'] ?? ''}`,
): Promise<Response> {
  return handleOwnerRun(
    new Request('http://localhost:3000/api/owner-run', {
      method: 'POST',
      headers: authorization === null ? {} : { authorization },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    source,
    fakes.dependencies,
  );
}
