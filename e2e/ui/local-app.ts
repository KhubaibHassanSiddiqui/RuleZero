// TEST ONLY. The built web app as a browser sees it, with the API served in this process: the real
// handlers over emulated Redis, a scripted model behind the real adapter and ledger, real local
// Chromium and the real built LegacyMart. Everything that is not `/api/*` is forwarded to the built
// web app, which itself has no storage and no secrets. There is no test mode in the application:
// nothing in it can select any of this. Whatever it shows is local test-double evidence, not
// evidence about a model, Upstash or Vercel.
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, request as forward, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import { parseWebEnv } from '../../apps/web/src/server/config/env';
import { PlaywrightBrowser } from '../../apps/web/src/server/infrastructure/browser/playwright-browser';
import { checkHealth } from '../../apps/web/src/server/infrastructure/health';
import { readStorageState } from '../../apps/web/src/server/infrastructure/redis/storage-state';
import { createApiHarness, type ApiHarness, type ApiHarnessOptions } from '../../apps/web/tests/fakes/api-harness';
import { listen, shut, startBuiltTarget } from '../../apps/web/tests/fakes/built-target';

/** Settings only LegacyMart receives. The default scripted agents can reconstruct exactly these. */
export const SOLVABLE_SETTINGS = {
  goldDiscountBps: 1_000,
  bulkThresholdCents: 20_000,
  bulkDiscountBps: 0,
  weekendGoldBonusBps: 0,
  internationalSurchargeCents: 500,
  internationalExcludesDiscounts: false,
  discountCapBps: null,
};

export interface ApiRequest {
  readonly method: string;
  readonly path: string;
  readonly idempotencyKey: string | null;
  readonly body: string;
}

/** What the local server does with one API request instead of answering it normally. */
export type Fault =
  /** The handler runs and its reply is then lost. */
  | 'lose-reply'
  /** The connection drops at once and the handler goes on, as when a held request breaks mid-run. */
  | 'detach'
  /** Nothing reaches the handler, and the connection drops. */
  | 'drop'
  | { readonly status: number; readonly body: unknown };

async function freePort(): Promise<number> {
  const probe = createServer();
  const port = await listen(probe);
  await shut(probe);
  return port;
}

async function startWeb(port: number, targetOrigin: string): Promise<ChildProcess> {
  const directory = resolve('apps/web');
  const inherited = Object.fromEntries(
    ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE'].flatMap((name) =>
      process.env[name] === undefined ? [] : [[name, process.env[name]]],
    ),
  );
  const child = spawn(
    process.execPath,
    [join(directory, 'node_modules/next/dist/bin/next'), 'start', '--port', String(port)],
    {
      cwd: directory,
      // Defined-but-empty values stop Next.js from loading real ones from an owner's .env.local.
      env: {
        ...inherited,
        NODE_ENV: 'production',
        NEXT_TELEMETRY_DISABLED: '1',
        TARGET_PUBLIC_ORIGIN: targetOrigin,
        RUNS_PAUSED: 'true',
        LITELLM_API_KEY: '',
        UPSTASH_REDIS_REST_URL: '',
        UPSTASH_REDIS_REST_TOKEN: '',
        KV_REST_API_URL: '',
        KV_REST_API_TOKEN: '',
        SESSION_SIGNING_SECRET: '',
        VERCEL: '',
        VERCEL_ENV: '',
      },
      stdio: ['ignore', 'ignore', 'ignore'],
    },
  );
  const deadline = Date.now() + 60_000;
  for (;;) {
    const up = await fetch(`http://localhost:${port}/`).then(
      (response) => response.ok,
      () => false,
    );
    if (up) return child;
    if (Date.now() > deadline || child.exitCode !== null) {
      child.kill();
      throw new Error('the built web app did not start; run `pnpm build` first');
    }
    await new Promise((done) => setTimeout(done, 200));
  }
}

/**
 * Breaks a reply after it has begun. Closing a reused connection before any byte would not do:
 * Chromium then sends the request again by itself, and the page would never see the loss.
 */
const breakOff = (outgoing: ServerResponse): void => {
  outgoing.writeHead(200, { 'content-type': 'application/json', 'content-length': '1000' });
  outgoing.write('{', () => outgoing.destroy());
};

export async function startLocalApp() {
  const state: {
    harness: ApiHarness | null;
    faults: { match: (request: ApiRequest) => boolean; fault: Fault; times: number }[];
    requests: ApiRequest[];
    sessions: PlaywrightBrowser[];
    webPort: number;
  } = { harness: null, faults: [], requests: [], sessions: [], webPort: 0 };
  let origin = '';

  async function api(incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of incoming) chunks.push(chunk as Buffer);
    const harness = state.harness;
    if (!harness) throw new Error('no harness');
    const key = incoming.headers['idempotency-key'];
    const seen: ApiRequest = {
      method: incoming.method ?? 'GET',
      path: incoming.url ?? '/',
      idempotencyKey: typeof key === 'string' ? key : null,
      body: Buffer.concat(chunks).toString('utf8'),
    };
    state.requests.push(seen);
    const planned = state.faults.find((entry) => entry.times > 0 && entry.match(seen));
    if (planned) planned.times -= 1;
    if (planned?.fault === 'drop') {
      breakOff(outgoing);
      return;
    }
    if (planned && typeof planned.fault === 'object') {
      outgoing.writeHead(planned.fault.status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      outgoing.end(JSON.stringify(planned.fault.body));
      return;
    }
    if (planned?.fault === 'detach') breakOff(outgoing);
    let response: Response;
    if (seen.method === 'GET' && seen.path === '/api/health') {
      // Read afresh each time: the application's short cache is covered by unit tests.
      const health = await checkHealth(parseWebEnv(harness.env), (config) =>
        readStorageState({ ...harness.reader }, config.CONTEST_NAMESPACE),
      );
      response = Response.json(health.body, { status: health.status, headers: { 'cache-control': 'no-store' } });
    } else {
      response = await harness.handle(
        new Request(`${origin}${seen.path}`, {
          method: seen.method,
          headers: incoming.headers as Record<string, string>,
          ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
        }),
      );
    }
    const body = Buffer.from(await response.arrayBuffer());
    if (planned?.fault === 'detach') return;
    if (planned?.fault === 'lose-reply') {
      breakOff(outgoing);
      return;
    }
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(body);
  }

  const server: Server = createServer((incoming, outgoing) => {
    if ((incoming.url ?? '').startsWith('/api/')) {
      void api(incoming, outgoing).catch(() => outgoing.destroy());
      return;
    }
    const upstream = forward(
      { host: 'localhost', port: state.webPort, path: incoming.url, method: incoming.method, headers: incoming.headers },
      (reply) => {
        outgoing.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(outgoing);
      },
    );
    upstream.on('error', () => outgoing.destroy());
    incoming.pipe(upstream);
  });
  origin = `http://localhost:${await listen(server)}`;
  const target = await startBuiltTarget({ handoffOrigin: origin });
  state.webPort = await freePort();
  const web = await startWeb(state.webPort, target.origin);

  return {
    origin,
    target,
    /** A fresh store, quota and script: nothing carries over between tests. */
    reset(options: ApiHarnessOptions = {}): ApiHarness {
      state.faults = [];
      state.requests = [];
      state.sessions = [];
      state.harness = createApiHarness({
        ...options,
        env: { APP_ORIGIN: origin, TARGET_PUBLIC_ORIGIN: target.origin, ...options.env },
        fetch: options.fetch ?? globalThis.fetch,
        browser:
          options.browser ??
          ((ref, phase) => {
            const session = new PlaywrightBrowser({ target: ref, phase });
            state.sessions.push(session);
            return session;
          }),
      });
      return state.harness;
    },
    inject(match: (request: ApiRequest) => boolean, fault: Fault, times = 1): void {
      state.faults.push({ match, fault, times });
    },
    requests: (): readonly ApiRequest[] => state.requests,
    /** "METHOD /path" of every API request that would start or change something. */
    mutations: (): string[] =>
      state.requests
        .filter((entry) => entry.method !== 'GET' && entry.path !== '/api/session')
        .map((entry) => `${entry.method} ${entry.path.replace(/[0-9a-f-]{36}/, ':id')}`),
    /** The judge's side: settings that go to LegacyMart and nowhere else. */
    async challenge(settings: Record<string, unknown> = SOLVABLE_SETTINGS): Promise<{ url: string; token: string }> {
      const response = await fetch(`${target.origin}/api/challenges`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const { challengeUrl } = (await response.json()) as { challengeUrl: string };
      return { url: challengeUrl, token: challengeUrl.split('/').at(-1) ?? '' };
    },
    async stop(): Promise<void> {
      web.kill();
      await shut(server);
      await target.stop();
    },
  };
}

export type LocalApp = Awaited<ReturnType<typeof startLocalApp>>;
