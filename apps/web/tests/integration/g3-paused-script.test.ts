// The hosted paused-check script against the real handlers on the in-memory emulation, with invented
// origins and no network. This is not evidence about any deployment or about Upstash.
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseWebEnv } from '../../src/server/config/env';
import { checkHealth } from '../../src/server/infrastructure/health';
import { readStorageState } from '../../src/server/infrastructure/redis/storage-state';
import { createApiHarness } from '../fakes/api-harness';

interface Script {
  runPausedChecks: (options: {
    webOrigin: string;
    targetOrigin: string;
    fetch: (url: string, init: RequestInit) => Promise<Response>;
    print: (line: string) => void;
  }) => Promise<{ passed: boolean }>;
}
// A variable address: the script is plain JavaScript without type declarations.
const address = pathToFileURL(resolve('scripts/smoke/g3-paused.mjs')).href;
const { runPausedChecks } = (await import(address)) as Script;

const WEB = 'https://rulezero.example';
const TARGET = 'https://legacymart.example';

interface Sent {
  readonly method: string;
  readonly url: string;
}

type Fault = (sent: Sent, healthReplies: number) => Response | Error | null;

function deployment(options: { paused?: boolean; fault?: Fault } = {}) {
  const token = `tok-${randomBytes(30).toString('base64url')}`;
  const link = `${TARGET}/challenge/${token}`;
  const harness = createApiHarness({
    env: { APP_ORIGIN: WEB, TARGET_PUBLIC_ORIGIN: TARGET, RUNS_PAUSED: String(options.paused ?? true) },
    // LegacyMart's random-challenge reply, as the web server reads it.
    fetch: () =>
      Promise.resolve(
        Response.json({ challengeUrl: link, expiresAt: new Date(Date.now() + 86_400_000).toISOString() }, { status: 201 }),
      ),
  });
  const sent: Sent[] = [];
  const cookies: string[] = [];
  const lines: string[] = [];
  const runIds = new Set<string>();
  let healthReplies = 0;

  async function fetch(url: string, init: RequestInit): Promise<Response> {
    const request = { method: init.method ?? 'GET', url };
    sent.push(request);
    const { origin, pathname } = new URL(url);
    if (pathname === '/api/health' && origin === WEB) healthReplies += 1;
    const fault = options.fault?.(request, healthReplies);
    if (fault instanceof Error) throw fault;
    if (fault) return fault;
    if (origin === TARGET) {
      if (pathname === '/editor/handoff') return new Response('hand-off page', { status: 200 });
      return pathname === '/api/health' ? Response.json({ status: 'ok' }) : new Response(null, { status: 404 });
    }
    if (pathname === '/api/health') {
      const { status, body } = await checkHealth(parseWebEnv(harness.env), (config) =>
        readStorageState(harness.reader, config.CONTEST_NAMESPACE),
      );
      return Response.json(body, { status });
    }
    const response = await harness.handle(new Request(url, init));
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    if (cookie) cookies.push(cookie);
    if (pathname === '/api/runs' && response.status === 202) {
      runIds.add(((await response.clone().json()) as { runId: string }).runId);
    }
    return response;
  }

  const run = () =>
    runPausedChecks({ webOrigin: WEB, targetOrigin: TARGET, fetch, print: (line) => lines.push(line) });
  const paidRoutes = () => sent.filter(({ url }) => /\/(execute|compare)$/.test(new URL(url).pathname));
  return { harness, run, sent, lines, cookies, runIds, token, paidRoutes };
}

describe('paused hosted-check script', () => {
  it('passes against the paused handlers, changing no budget and printing nothing private', async () => {
    const hosted = deployment();
    expect(await hosted.run(), hosted.lines.join('\n')).toEqual({ passed: true });
    expect(hosted.lines.filter((line) => line.startsWith('FAIL'))).toEqual([]);
    expect(hosted.lines.at(-1)).toMatch(/^paused hosted checks: (\d+)\/\1 passed$/);
    for (const group of ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'H9', 'H10', 'H11', 'H12']) {
      expect(hosted.lines.some((line) => line.startsWith(`PASS ${group} `)), group).toBe(true);
    }

    // No model request, target submission, budget, fence, claim, lease or ledger record.
    expect(hosted.harness.requests).toEqual([]);
    expect(hosted.harness.target.submitted).toEqual([]);
    const stored = await hosted.harness.stored();
    const names = [...stored.keys()].map((key) => key.slice(hosted.harness.prefix.length));
    expect(names.filter((name) => /^(budget|fence|active|calls:|run:|owner-run:)/.test(name))).toEqual([]);
    for (const key of stored.keys()) expect(await hosted.harness.redis.ttl(key), key).toBeGreaterThan(0);
    // Two runs, as the plan states.
    expect(hosted.runIds.size).toBe(2);
    expect(names.filter((name) => name.startsWith('doc:'))).toHaveLength(2);
    expect(await hosted.harness.redis.get(`${hosted.harness.prefix}rl:create:all:${await createWindow(hosted)}`)).toBe('2');

    const printed = hosted.lines.join('\n');
    expect(hosted.cookies).toHaveLength(2);
    for (const secret of [hosted.token, 'SYNTHETIC', WEB, TARGET, ...hosted.runIds, ...hosted.cookies]) {
      expect(printed).not.toContain(secret);
    }
    // Every execute and compare followed a health check directly.
    for (const [index, { url }] of hosted.sent.entries()) {
      if (/\/(execute|compare)$/.test(new URL(url).pathname)) {
        expect(hosted.sent[index - 1]?.url).toBe(`${WEB}/api/health`);
      }
    }
    expect(hosted.paidRoutes().length).toBeGreaterThan(0);
  }, 30_000);

  it('stops at once when the deployment is not paused', async () => {
    const hosted = deployment({ paused: false });
    expect(await hosted.run()).toEqual({ passed: false });
    expect(hosted.sent).toEqual([{ method: 'GET', url: `${WEB}/api/health` }]);
    expect(hosted.lines[0]).toBe('FAIL H1: health says paused (200)');
  });

  it('sends no execute or compare when the pause is lifted part way through', async () => {
    const hosted = deployment({
      fault: (sent, healthReplies) =>
        sent.url === `${WEB}/api/health` && healthReplies > 1 ? Response.json({ status: 'ok', paused: false }) : null,
    });
    expect(await hosted.run()).toEqual({ passed: false });
    expect(hosted.paidRoutes()).toEqual([]);
    expect(hosted.sent.at(-1)?.url).toBe(`${WEB}/api/health`);
    expect(hosted.lines).toContain('FAIL H9: health says paused (200)');
  }, 30_000);

  it('stops at the first failed check', async () => {
    const hosted = deployment({
      fault: (sent) => (sent.url === `${WEB}/api/owner-run` ? new Response(null, { status: 200 }) : null),
    });
    expect(await hosted.run()).toEqual({ passed: false });
    expect(hosted.lines).toContain('FAIL H2 removed web routes are gone (200, 404, 404, 404)');
    expect(hosted.sent.some(({ url }) => url.endsWith('/api/session'))).toBe(false);
    expect(await hosted.harness.stored()).toEqual(new Map());
  });

  it('prints only the name of a request error', async () => {
    const hosted = deployment({
      fault: (sent) =>
        sent.url === `${WEB}/api/runs` ? new TypeError(`fetch failed for ${TARGET}/challenge/private`) : null,
    });
    expect(await hosted.run()).toEqual({ passed: false });
    expect(hosted.lines.join('\n')).not.toContain('private');
    expect(hosted.lines.some((line) => /^FAIL .+ \(request or reply error: TypeError\)$/.test(line))).toBe(true);
  }, 30_000);

  it.each([
    ['http://rulezero.example', TARGET],
    [`${WEB}/`, TARGET],
    [WEB, WEB],
    ['', ''],
  ])('refuses the origins %s and %s without sending anything', async (webOrigin, targetOrigin) => {
    const sent: string[] = [];
    const fetch = (url: string) => {
      sent.push(url);
      return Promise.resolve(new Response(null));
    };
    expect(await runPausedChecks({ webOrigin, targetOrigin, fetch, print: () => undefined })).toEqual({ passed: false });
    expect(sent).toEqual([]);
  });
});

/** The suffix of the creation counter, read from the stored key names. */
async function createWindow(hosted: ReturnType<typeof deployment>): Promise<string> {
  const keys = await hosted.harness.redis.keys(`${hosted.harness.prefix}rl:create:all:*`);
  return keys[0]?.split(':').at(-1) ?? '';
}
