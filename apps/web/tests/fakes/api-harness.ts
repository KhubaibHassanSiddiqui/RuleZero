// TEST ONLY. The real API handlers over emulated Redis, a scripted gateway behind the real model
// adapter, and an injected browser. Nothing here can be selected by production configuration or by
// a request: it exists only because a test passes it to the handlers.
import { randomBytes, randomUUID } from 'node:crypto';
import type { CreateCompletion } from '../../src/server/infrastructure/model/litellm-gateway';
import { createModelPort } from '../../src/server/infrastructure/model/litellm-gateway';
import {
  handleCancel,
  handleCompare,
  handleCreateChallenge,
  handleCreateRun,
  handleEvents,
  handleExecute,
  handleExport,
  handleSession,
  handleSnapshot,
  type ApiDependencies,
} from '../../src/server/infrastructure/http/api';
import { contestKeyPrefix } from '../../src/server/infrastructure/redis/run-ledger';
import type { ScriptRunner } from '../../src/server/ports/script-runner';
import type { AgentRole } from '../../src/server/config/models';
import { memoryRedis } from './memory-redis';
import { falsifyAndRevise, scriptedTransport, type Scripts, type SeenRequest } from './scripted-agents';
import { tableTarget, type TableTarget } from './table-browser';
import { fakeWebEnv } from './web-env';

export const APP = 'http://localhost:3000';
export const TARGET = 'http://localhost:3001';
/** What a leak would look like: nothing else in a test contains these. */
export const FAKE_KEY = `fake-gateway-key-${'k'.repeat(20)}`;
export const STORE_STUB = `fake-storage-token-${'t'.repeat(20)}`;
/** A gateway cost that must stay private. */
export const GATEWAY_COST_HEADER = '0.004242';

export const CAPS = {
  RUNS_PAUSED: 'false',
  BUDGET_ENFORCEMENT_MODE: 'conservative-call-cap',
  GLOBAL_MAX_MODEL_CALLS: '178',
  DEV_MAX_MODEL_CALLS: '58',
  JUDGING_MAX_MODEL_CALLS: '120',
};

export const challengeUrl = (token = `tok-${randomBytes(30).toString('base64url')}`, origin = TARGET) =>
  `${origin}/challenge/${token}`;

export interface ApiHarnessOptions {
  env?: Record<string, string>;
  scripts?: Scripts;
  target?: TableTarget;
  browser?: ApiDependencies['browser'];
  quoteBrowser?: ApiDependencies['quoteBrowser'];
  fetch?: typeof globalThis.fetch;
  /** Wraps storage, to inject faults or observe operations. */
  storage?: (runner: ScriptRunner) => ScriptRunner;
  transport?: (inner: CreateCompletion) => CreateCompletion;
  watchIntervalMs?: number;
}

export function createApiHarness(options: ApiHarnessOptions = {}) {
  const { redis, runner } = memoryRedis();
  const namespace = `test-${randomUUID().slice(0, 18)}`;
  const env: Record<string, string | undefined> = fakeWebEnv({
    LITELLM_API_KEY: FAKE_KEY,
    UPSTASH_REDIS_REST_TOKEN: STORE_STUB,
    SESSION_SIGNING_SECRET: randomBytes(32).toString('base64'),
    CONTEST_NAMESPACE: namespace,
    ...CAPS,
    ...options.env,
  });
  const target = options.target ?? tableTarget();
  const requests: SeenRequest[] = [];
  const turns = new Map<AgentRole, number>();
  const logs: string[] = [];
  let skew = 0;
  const dependencies: ApiDependencies = {
    storage: () => (options.storage ? options.storage(runner) : runner),
    model: (_env, permits) => {
      const inner = scriptedTransport(options.scripts ?? falsifyAndRevise, requests, turns, {
        'x-litellm-response-cost': GATEWAY_COST_HEADER,
      });
      return createModelPort(options.transport ? options.transport(inner) : inner, { permits });
    },
    browser: options.browser ?? ((_target, phase) => target.create(phase)),
    quoteBrowser:
      options.quoteBrowser ??
      (() => {
        throw new Error('no registered application in this test');
      }),
    fetch: options.fetch ?? (() => Promise.reject(new Error('no outbound requests in this test'))),
    now: () => Date.now() + skew,
    log: (line) => logs.push(line),
    ...(options.watchIntervalMs === undefined ? {} : { watchIntervalMs: options.watchIntervalMs }),
  };

  /** Routes a request exactly as the app directory does. */
  function handle(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const method = request.method;
    const run = /^\/api\/runs\/([^/]+)(?:\/(execute|events|cancel|compare|export))?$/.exec(pathname);
    if (method === 'POST' && pathname === '/api/session') return handleSession(env, dependencies)(request);
    if (method === 'POST' && pathname === '/api/challenges') return handleCreateChallenge(env, dependencies)(request);
    if (method === 'POST' && pathname === '/api/runs') return handleCreateRun(env, dependencies)(request);
    if (run) {
      const [, id = '', action] = run;
      if (method === 'GET' && action === undefined) return handleSnapshot(env, dependencies)(request, id);
      if (method === 'GET' && action === 'events') return handleEvents(env, dependencies)(request, id);
      if (method === 'GET' && action === 'export') return handleExport(env, dependencies)(request, id);
      if (method === 'POST' && action === 'execute') return handleExecute(env, dependencies)(request, id);
      if (method === 'POST' && action === 'cancel') return handleCancel(env, dependencies)(request, id);
      if (method === 'POST' && action === 'compare') return handleCompare(env, dependencies)(request, id);
    }
    return Promise.resolve(new Response(null, { status: 404 }));
  }

  const prefix = contestKeyPrefix(namespace);

  return {
    env,
    redis,
    runner,
    /** The single read commands of the health check, on the same emulation. */
    reader: {
      get: (key: string) => redis.get(key),
      hget: (key: string, field: string) => redis.hget(key, field),
      exists: async (key: string) => (await redis.exists(key)) > 0,
    },
    dependencies,
    target,
    requests,
    logs,
    prefix,
    handle,
    advance: (ms: number) => {
      skew += ms;
    },
    budget: async (field: string) => Number((await redis.hget(`${prefix}budget`, field)) ?? 0),
    /** Every string stored under this harness's namespace, by key. */
    async stored(): Promise<Map<string, string>> {
      const out = new Map<string, string>();
      for (const key of await redis.keys(`${prefix}*`)) {
        const type = await redis.type(key);
        const value =
          type === 'hash'
            ? JSON.stringify(await redis.hgetall(key))
            : type === 'list'
              ? JSON.stringify(await redis.lrange(key, 0, -1))
              : type === 'zset'
                ? JSON.stringify(await redis.zrange(key, 0, -1))
                : String(await redis.get(key));
        out.set(key, value);
      }
      return out;
    },
  };
}

export type ApiHarness = ReturnType<typeof createApiHarness>;

export interface CallOptions {
  body?: unknown;
  /** Sent as written instead of `body`. */
  raw?: string;
  origin?: string | null;
  contentType?: string | null;
  cookie?: string | null;
  headers?: Record<string, string>;
}

/** A browser's side of the API: it keeps the cookie, and sends the origin and JSON type. */
export function createClient(send: (request: Request) => Promise<Response>, base = APP) {
  let cookie: string | null = null;

  async function call(method: 'GET' | 'POST', path: string, options: CallOptions = {}) {
    const headers: Record<string, string> = { ...options.headers };
    const sent = options.cookie === undefined ? cookie : options.cookie;
    if (sent !== null) headers['cookie'] = sent;
    let body: string | undefined;
    if (method === 'POST') {
      const origin = options.origin === undefined ? base : options.origin;
      if (origin !== null) headers['origin'] = origin;
      const type = options.contentType === undefined ? 'application/json' : options.contentType;
      if (type !== null) headers['content-type'] = type;
      body = options.raw ?? JSON.stringify(options.body ?? {});
    }
    const response = await send(
      new Request(`${base}${path}`, { method, headers, ...(body === undefined ? {} : { body }) }),
    );
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      text,
      json: (text === '' ? null : JSON.parse(text)) as Record<string, unknown>,
    };
  }

  const client = {
    call,
    get cookie() {
      return cookie;
    },
    async start() {
      const response = await call('POST', '/api/session');
      cookie = response.headers.get('set-cookie')?.split(';')[0] ?? null;
      return response;
    },
    create(url = challengeUrl(), key: string = randomUUID()) {
      return call('POST', '/api/runs', {
        body: { targetUrl: url, mode: 'ui' },
        headers: { 'idempotency-key': key },
      });
    },
    async queued(url = challengeUrl()): Promise<string> {
      const response = await client.create(url);
      if (response.status !== 202) throw new Error(`create failed: ${response.status} ${response.text}`);
      return String(response.json['runId']);
    },
    execute: (id: string) => call('POST', `/api/runs/${id}/execute`),
    cancel: (id: string) => call('POST', `/api/runs/${id}/cancel`),
    snapshot: (id: string) => call('GET', `/api/runs/${id}`),
    events: (id: string, after = 0) => call('GET', `/api/runs/${id}/events?after=${after}`),
    compare: (id: string, input: unknown) => call('POST', `/api/runs/${id}/compare`, { body: input }),
    export: (id: string) => call('GET', `/api/runs/${id}/export`),
  };
  return client;
}

export async function signedIn(harness: ApiHarness) {
  const client = createClient(harness.handle);
  await client.start();
  return client;
}
