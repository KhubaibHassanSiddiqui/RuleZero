// OWNER-RUN hosted G0 checks against the deployed apps. No model calls, no spend.
//   pnpm verify:g0              run every hosted check (needs SPIKE_TOKEN set on the web project)
//   pnpm verify:g0 --removed    afterwards: prove the same token no longer opens the routes
// The token is read from this shell's SPIKE_TOKEN variable, sent only to the fixed web origin,
// and never printed.
import { randomUUID } from 'node:crypto';

const HOSTED_WEB = 'https://rulezero-web.vercel.app';
const HOSTED_TARGET = 'https://rulezero-target.vercel.app';
const LOCAL = /^http:\/\/localhost:\d{1,5}$/;

function fail(message) {
  console.error(`g0: ${message}`);
  process.exit(1);
}

if (process.env.CI) fail('refusing to run in CI.');
// Overrides exist only to test this script locally; any other host is refused.
const origin = (name, fallback) => {
  const value = process.env[name] ?? fallback;
  if (value !== fallback && !LOCAL.test(value)) fail(`${name} may only be a localhost origin.`);
  return value;
};
const WEB = origin('G0_WEB_ORIGIN', HOSTED_WEB);
const TARGET = origin('G0_TARGET_ORIGIN', HOSTED_TARGET);

const token = (process.env.SPIKE_TOKEN ?? '').trim();
if (token.length < 32) fail('set SPIKE_TOKEN in this shell first (32+ characters).');

async function request(url, { body, auth = true, method = 'POST' } = {}) {
  try {
    const response = await fetch(url, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(150_000),
      headers: {
        ...(auth ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  } catch (error) {
    return { status: 0, body: { error: error instanceof Error ? error.name : 'unknown' } };
  }
}

const results = [];
function check(name, passed, detail = '') {
  results.push(passed);
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}
const redis = (body) => request(`${WEB}/api/spike/redis`, { body });

if (process.argv.includes('--removed')) {
  for (const route of ['browser', 'redis']) {
    const reply = await request(`${WEB}/api/spike/${route}`, { body: { action: 'read', probeId: randomUUID() } });
    check(`${route} diagnostic route rejects the old token`, reply.status === 404, `HTTP ${reply.status}`);
  }
} else {
  const web = await request(`${WEB}/api/health`, { method: 'GET', auth: false });
  check('web health ok and paused', web.status === 200 && web.body?.status === 'ok' && web.body?.paused === true, `HTTP ${web.status}`);
  const target = await request(`${TARGET}/api/health`, { method: 'GET', auth: false });
  check('target health ok', target.status === 200 && target.body?.status === 'ok', `HTTP ${target.status}`);
  const anonymous = await request(`${WEB}/api/spike/redis`, { auth: false, body: { action: 'probe' } });
  check('diagnostic route hidden without token', anonymous.status === 404, `HTTP ${anonymous.status}`);

  for (const run of [1, 2]) {
    const { status, body } = await request(`${WEB}/api/spike/browser`);
    const passed =
      status === 200 &&
      body?.ok === true &&
      body.editorBlocked === true &&
      body.freshContextClean === true &&
      body.submissions?.length === 5;
    const detail = body?.ok
      ? `node ${body.nodeVersion}, chromium ${body.browserVersion}, instanceRun ${body.instanceRun}, launch ${body.launchMs}ms, relaunch ${body.relaunchMs}ms, total ${body.totalMs}ms`
      : `HTTP ${status} ${body?.code ?? body?.error ?? ''} ${body?.stage ?? ''} ${body?.errorName ?? ''}`;
    check(`browser run ${run}`, passed, detail);
    if (status === 404) fail('HTTP 404: the token does not match or SPIKE_TOKEN is not deployed. Stopping.');
  }

  const probe = await redis({ action: 'probe' });
  check('redis admission, run cap, duplicate and stale writer', probe.body?.report?.passed === true, `HTTP ${probe.status}`);
  const read = await redis({ action: 'read', probeId: probe.body?.probeId ?? randomUUID() });
  check('redis counter readable by a later request', read.body?.persistedCalls === '12', `calls ${read.body?.persistedCalls ?? 'none'}`);

  const limits = await redis({ action: 'limits' });
  const entries = Object.entries(limits.body?.report?.checks ?? {});
  if (entries.length === 0) check('redis limits probe', false, `HTTP ${limits.status}`);
  for (const [name, passed] of entries) check(`redis limit: ${name}`, passed === true);

  const probeId = randomUUID();
  const contenders = await Promise.all(Array.from({ length: 8 }, () => redis({ action: 'contend', probeId })));
  const outcomes = contenders.map((reply) => reply.body?.outcome);
  const instances = new Set(contenders.map((reply) => reply.body?.instanceId).filter(Boolean)).size;
  check(
    '8 simultaneous requests: exactly one gets the lease',
    outcomes.filter((o) => o === 'OK').length === 1 && outcomes.filter((o) => o === 'BUSY').length === 7,
    `outcomes ${outcomes.join(',')}; distinct instances ${instances}`,
  );
}

const failed = results.filter((passed) => !passed).length;
console.log(`\ng0: ${results.length - failed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
