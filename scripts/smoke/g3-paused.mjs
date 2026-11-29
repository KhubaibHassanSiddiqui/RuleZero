// Phase 4 checkpoint C: zero-cost checks of the deployed run API while runs are paused.
// Run only with owner approval:  node scripts/smoke/g3-paused.mjs <web origin> <target origin>
// It reads no secret and no env file. It prints check names, status codes and error codes only:
// never a challenge link, cookie, run ID or reply text. It first requires the web health reply to
// say paused, asks again before every execute or compare, and stops at the first failure.
// It leaves two cancelled runs and rate counters in storage, all with an expiry. Nothing is deleted.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';

const TIMEOUT_MS = 20_000;
const FOREIGN_ORIGIN = 'https://foreign.example.invalid';
const COMPARE_INPUT = { amountCents: 23700, membership: 'gold', region: 'international', weekend: false };
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

const REMOVED_WEB = ['/api/owner-run', '/api/spike/adapter', '/api/spike/browser', '/api/spike/redis'].map((path) => [
  'POST',
  path,
]);
const REMOVED_TARGET = [
  ['GET', '/spike'],
  ['POST', '/api/spike/calculate'],
  ['GET', '/api/diagnostics/delay/probe'],
  ['GET', '/api/diagnostics/redirect/probe'],
  ['GET', '/api/diagnostics/sink/probe'],
];

function contractValidator() {
  const directory = new URL('../../contracts/', import.meta.url);
  const ajv = new Ajv2020({ allErrors: false, strict: false });
  formats(ajv);
  ajv.addSchema(
    readdirSync(directory)
      .filter((name) => name.endsWith('.schema.json'))
      .map((name) => JSON.parse(readFileSync(new URL(name, directory), 'utf8'))),
  );
  return (name, value) => ajv.getSchema(`https://rulezero.example/contracts/${name}.schema.json`)?.(value) === true;
}

class Stop extends Error {}

const exactHttpsOrigin = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value;
  } catch {
    return false;
  }
};

/** A server error code, only when it looks like one: nothing else from a reply is ever printed. */
const codeOf = (reply) => {
  const code = reply.json?.error?.code;
  return typeof code === 'string' && /^[A-Z_]{1,40}$/.test(code) ? code : null;
};

const shown = (replies) =>
  replies.map((reply) => (codeOf(reply) ? `${reply.status} ${codeOf(reply)}` : `${reply.status}`)).join(', ');

export async function runPausedChecks({ webOrigin, targetOrigin, fetch: fetchImpl, print }) {
  if (![webOrigin, targetOrigin].every(exactHttpsOrigin) || webOrigin === targetOrigin) {
    print('FAIL arguments: two different exact https origins are needed (web, then target)');
    return { passed: false };
  }
  const valid = contractValidator();
  let current = 'start';
  let count = 0;

  const check = (name, ok, replies = []) => {
    count += 1;
    print(`${ok ? 'PASS' : 'FAIL'} ${name}${replies.length ? ` (${shown(replies)})` : ''}`);
    if (!ok) throw new Stop();
  };

  async function send(base, method, path, { cookie, origin, contentType, body, key } = {}) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (method === 'POST') {
      if (origin !== null) headers.origin = origin ?? base;
      headers['content-type'] = contentType ?? 'application/json';
    }
    if (key) headers['idempotency-key'] = key;
    const response = await fetchImpl(`${base}${path}`, {
      method,
      headers,
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Not JSON: only the status matters.
    }
    return { status: response.status, headers: response.headers, text, json };
  }
  const web = (method, path, options) => send(webOrigin, method, path, options);
  const target = (method, path, options) => send(targetOrigin, method, path, options);

  const is = (reply, status, code) => reply.status === status && (code === undefined || codeOf(reply) === code);
  const uncached = (reply) =>
    (reply.headers.get('cache-control') ?? '').includes('no-store') &&
    reply.headers.get('access-control-allow-origin') === null;

  /** Execute and compare are only ever sent straight after this passes. */
  async function requirePaused(label) {
    current = `${label}: health says paused`;
    const reply = await web('GET', '/api/health');
    const paused = reply.status === 200 && isDeepStrictEqual(reply.json, { status: 'ok', paused: true });
    if (!paused) check(current, false, [reply]);
    return reply;
  }

  async function newSession(label) {
    const reply = await web('POST', '/api/session');
    const cookie = reply.headers.get('set-cookie') ?? '';
    const [pair = '', ...rest] = cookie.split(';').map((part) => part.trim());
    const attributes = rest.map((part) => part.toLowerCase());
    check(
      `${label} session: __Host- cookie, HttpOnly, Secure, SameSite=Strict, Path=/, no Domain, not cached, no CORS`,
      is(reply, 200) &&
        isDeepStrictEqual(reply.json, { ready: true }) &&
        /^__Host-rz_session=[^;,\s]+$/.test(pair) &&
        ['httponly', 'secure', 'samesite=strict', 'path=/'].every((name) => attributes.includes(name)) &&
        !attributes.some((attribute) => attribute.startsWith('domain=')) &&
        uncached(reply),
      [reply],
    );
    return pair;
  }

  const redacted = `${targetOrigin}/challenge/[redacted]`;

  try {
    const health = await requirePaused('H1');
    check('H1 web health says ok and paused', true, [health]);
    current = 'H1 target health';
    const targetHealth = await target('GET', '/api/health');
    check(current, is(targetHealth, 200), [targetHealth]);

    for (const [name, call, routes] of [
      ['web', web, REMOVED_WEB],
      ['target', target, REMOVED_TARGET],
    ]) {
      current = `H2 removed ${name} routes are gone`;
      const replies = [];
      for (const [method, path] of routes) replies.push(await call(method, path));
      check(current, replies.every((reply) => reply.status === 404), replies);
    }

    current = 'H3 session';
    const a = await newSession('H3 first');

    current = 'H4 refusals';
    const synthetic = `${targetOrigin}/challenge/SYNTHETIC-paused-check`;
    const noOrigin = await web('POST', '/api/session', { origin: null });
    const wrongOrigin = await web('POST', '/api/session', { origin: FOREIGN_ORIGIN });
    check('H4 a missing or foreign origin is refused', [noOrigin, wrongOrigin].every((r) => is(r, 403, 'ORIGIN_DENIED')), [
      noOrigin,
      wrongOrigin,
    ]);
    const wrongType = await web('POST', '/api/session', { contentType: 'text/plain' });
    const extraField = await web('POST', '/api/session', { body: { extra: 1 } });
    check(
      'H4 a wrong content type or an extra field is refused',
      [wrongType, extraField].every((r) => is(r, 400, 'INVALID_INPUT')),
      [wrongType, extraField],
    );
    const create = (cookie, key, targetUrl, mode = 'ui') =>
      web('POST', '/api/runs', { cookie, key, body: { targetUrl, mode } });
    const sessionless = await create(undefined, randomUUID(), synthetic);
    check('H4 create without a session is refused', is(sessionless, 403, 'ORIGIN_DENIED'), [sessionless]);

    current = 'H5 random challenge';
    const challenge = await web('POST', '/api/challenges', { cookie: a });
    const link = typeof challenge.json?.challengeUrl === 'string' ? challenge.json.challengeUrl : '';
    const token = link.startsWith(`${targetOrigin}/challenge/`) ? link.slice(`${targetOrigin}/challenge/`.length) : '';
    check(
      'H5 a new challenge links to the configured target only',
      is(challenge, 201) && /^[A-Za-z0-9_-]{1,256}$/.test(token) && uncached(challenge),
      [challenge],
    );
    current = 'H5 popup page';
    const handoff = await target('GET', '/editor/handoff');
    check('H5 the popup page exists, so LegacyMart names a RuleZero origin', handoff.status === 200, [handoff]);
    const hidesToken = (reply) => !reply.text.includes(token);

    current = 'H6 refused creates';
    const apiMode = await create(a, randomUUID(), link, 'api');
    const foreign = await create(a, randomUUID(), `${FOREIGN_ORIGIN}/challenge/SYNTHETIC`);
    check(
      'H6 api mode and a foreign target are refused',
      [apiMode, foreign].every((r) => is(r, 400, 'INVALID_INPUT')),
      [apiMode, foreign],
    );

    current = 'H7 parallel creates';
    const key = randomUUID();
    const parallel = await Promise.all(Array.from({ length: 5 }, () => create(a, key, link)));
    const runIds = new Set(parallel.map((reply) => reply.json?.runId));
    const [runId] = runIds;
    check(
      'H7 five parallel creates with one key make one queued run',
      parallel.every((reply) => is(reply, 202) && reply.json?.status === 'QUEUED') &&
        runIds.size === 1 &&
        UUID.test(String(runId)),
      parallel,
    );
    const changed = await create(a, key, synthetic);
    check('H7 the same key with another request conflicts', is(changed, 409, 'CONFLICT'), [changed]);
    const second = await create(a, randomUUID(), link);
    check('H7 a second run is refused while one is queued', is(second, 429, 'BUSY'), [second]);

    current = 'H8 reads';
    const path = `/api/runs/${runId}`;
    const snapshot = await web('GET', path, { cookie: a });
    check(
      'H8 the snapshot is queued, contract-valid, redacted and has no cost',
      is(snapshot, 200) &&
        valid('run-snapshot', snapshot.json) &&
        snapshot.json.status === 'QUEUED' &&
        snapshot.json.targetUrl === redacted &&
        snapshot.json.usage.costMicrousd === null &&
        uncached(snapshot) &&
        hidesToken(snapshot),
      [snapshot],
    );
    const events = await web('GET', `${path}/events?after=0`, { cookie: a });
    const eventsValid = (reply) =>
      Array.isArray(reply.json?.events) && reply.json.events.every((event) => valid('run-event', event));
    check('H8 events are contract-valid', is(events, 200) && eventsValid(events) && uncached(events) && hidesToken(events), [
      events,
    ]);

    current = 'H9 ownership';
    const b = await newSession('H9 second');
    const everyRoute = async (cookie, id) => {
      const base = `/api/runs/${id}`;
      const replies = [];
      for (const suffix of ['', '/events?after=0', '/export']) replies.push(await web('GET', `${base}${suffix}`, { cookie }));
      replies.push(await web('POST', `${base}/cancel`, { cookie }));
      for (const [suffix, body] of [
        ['/execute', {}],
        ['/compare', COMPARE_INPUT],
      ]) {
        await requirePaused('H9');
        replies.push(await web('POST', `${base}${suffix}`, { cookie, body }));
      }
      return replies;
    };
    const denied = [
      ['another session gets the same 404 on all six routes', await everyRoute(b, runId)],
      ['no session gets the same 404 on all six routes', await everyRoute(undefined, runId)],
      ['an unknown run gets the same 404 on all six routes', await everyRoute(a, randomUUID())],
    ];
    const withoutRequestId = (reply) => JSON.stringify({ ...reply.json?.error, requestId: undefined });
    const bodies = new Set(denied.flatMap(([, replies]) => replies.map(withoutRequestId)));
    for (const [name, replies] of denied) {
      check(`H9 ${name}`, bodies.size === 1 && replies.every((reply) => is(reply, 404, 'NOT_FOUND')), replies);
    }

    current = 'H10 paused execute';
    const before = await web('GET', path, { cookie: a });
    const eventsBefore = await web('GET', `${path}/events?after=0`, { cookie: a });
    for (const attempt of ['first', 'second']) {
      await requirePaused('H10');
      current = `H10 ${attempt} execute`;
      const refused = await web('POST', `${path}/execute`, { cookie: a });
      check(`H10 the ${attempt} execute is refused as not ready`, is(refused, 503, 'NOT_READY'), [refused]);
    }
    const after = await web('GET', path, { cookie: a });
    const eventsAfter = await web('GET', `${path}/events?after=0`, { cookie: a });
    check(
      'H10 the run is still queued and unchanged, with no new event, call or target attempt',
      is(after, 200) &&
        isDeepStrictEqual(after.json, before.json) &&
        isDeepStrictEqual(eventsAfter.json, eventsBefore.json) &&
        after.json.status === 'QUEUED' &&
        after.json.targetAttempts === 0 &&
        after.json.usage.calls === 0,
      [after, eventsAfter],
    );

    await requirePaused('H11');
    current = 'H11 queued run';
    const compared = await web('POST', `${path}/compare`, { cookie: a, body: COMPARE_INPUT });
    check('H11 compare is refused as not ready', is(compared, 503, 'NOT_READY'), [compared]);
    const early = await web('GET', `${path}/export`, { cookie: a });
    check('H11 export of an unfinished run is refused', is(early, 409, 'CONFLICT'), [early]);

    current = 'H12 cancel';
    const cancels = [await web('POST', `${path}/cancel`, { cookie: a }), await web('POST', `${path}/cancel`, { cookie: a })];
    check(
      'H12 cancel ends the queued run and is safe to repeat',
      cancels.every((reply) => is(reply, 202) && reply.json?.status === 'CANCELLED'),
      cancels,
    );
    const ended = await web('GET', path, { cookie: a });
    const endedEvents = await web('GET', `${path}/events?after=0`, { cookie: a });
    check(
      'H12 the cancelled snapshot and events are contract-valid',
      is(ended, 200) &&
        valid('run-snapshot', ended.json) &&
        ended.json.status === 'CANCELLED' &&
        ended.json.targetAttempts === 0 &&
        ended.json.usage.calls === 0 &&
        hidesToken(ended) &&
        is(endedEvents, 200) &&
        eventsValid(endedEvents) &&
        hidesToken(endedEvents),
      [ended, endedEvents],
    );
    const exported = await web('GET', `${path}/export`, { cookie: a });
    check(
      'H12 the export is a contract-valid attachment without the link token',
      is(exported, 200) &&
        valid('run-export', exported.json) &&
        (exported.headers.get('content-disposition') ?? '').startsWith('attachment;') &&
        uncached(exported) &&
        hidesToken(exported),
      [exported],
    );
    const next = await create(a, randomUUID(), link);
    const nextId = String(next.json?.runId);
    check('H12 a new run is accepted once the queue slot is free', is(next, 202) && UUID.test(nextId) && nextId !== runId, [
      next,
    ]);
    const nextCancel = await web('POST', `/api/runs/${nextId}/cancel`, { cookie: a });
    check('H12 the second run is cancelled', is(nextCancel, 202) && nextCancel.json?.status === 'CANCELLED', [nextCancel]);
  } catch (error) {
    // Only the error's name: a request error message can contain an address.
    if (!(error instanceof Stop)) {
      const name = error instanceof Error && /^[A-Za-z]{1,40}$/.test(error.name) ? error.name : 'Error';
      print(`FAIL ${current} (request or reply error: ${name})`);
    }
    print('paused hosted checks: STOPPED at the first failure. Do not rerun before reviewing it.');
    return { passed: false };
  }
  print(`paused hosted checks: ${count}/${count} passed`);
  return { passed: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [webOrigin = '', targetOrigin = ''] = process.argv.slice(2);
  const { passed } = await runPausedChecks({
    webOrigin,
    targetOrigin,
    fetch: globalThis.fetch,
    print: (line) => console.log(line),
  });
  process.exitCode = passed ? 0 : 1;
}
