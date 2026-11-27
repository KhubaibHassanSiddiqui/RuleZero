// TEMPORARY. OWNER-RUN hosted Phase 2 checks against the deployed apps. No model calls, no spend.
//   pnpm verify:phase2              needs SPIKE_TOKEN on the web project and
//                                   TARGET_DIAGNOSTICS=enabled on the target project
//   pnpm verify:phase2 --removed    afterwards: prove every diagnostic route is closed again
// The token is read from this shell's SPIKE_TOKEN variable, sent only to the fixed web origin and
// never printed. This script creates one synthetic challenge, keeps its URL in memory, sends it
// only to the web diagnostic route in the request body, and never prints it.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const HOSTED_WEB = 'https://rulezero-web.vercel.app';
const HOSTED_TARGET = 'https://rulezero-target.vercel.app';
const LOCAL = /^http:\/\/localhost:\d{1,5}$/;

function fail(message) {
  console.error(`phase2: ${message}`);
  process.exit(1);
}

// Overrides exist only for the local rehearsal; any other host is refused.
const origin = (name, fallback) => {
  const value = process.env[name] ?? fallback;
  if (value !== fallback && !LOCAL.test(value)) fail(`${name} may only be a localhost origin.`);
  return value;
};
const WEB = origin('P2_WEB_ORIGIN', HOSTED_WEB);
const TARGET = origin('P2_TARGET_ORIGIN', HOSTED_TARGET);
const rehearsal = LOCAL.test(WEB) && LOCAL.test(TARGET);
if (process.env.CI && !rehearsal) fail('refusing to run the hosted checks in CI.');

const token = (process.env.SPIKE_TOKEN ?? '').trim();
if (token.length < 32) fail('set SPIKE_TOKEN in this shell first (32+ characters).');

async function request(url, { body, auth = false, method = 'POST' } = {}) {
  try {
    const response = await fetch(url, {
      method,
      redirect: 'manual',
      signal: AbortSignal.timeout(150_000),
      headers: {
        ...(auth ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Not every reply is JSON.
    }
    return { status: response.status, body: json, text };
  } catch (error) {
    // The class name only: a message can contain a URL.
    return { status: 0, body: null, text: '', error: error instanceof Error ? error.name : 'unknown' };
  }
}

const results = [];
function check(name, passed, detail = '') {
  results.push(passed);
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}
const finish = () => {
  const failed = results.filter((passed) => !passed).length;
  console.log(`\nphase2: ${results.length - failed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
};

const adapter = (body) => request(`${WEB}/api/spike/adapter`, { body, auth: true });
const diagnosticUrl = (kind, probe) => `${TARGET}/api/diagnostics/${kind}/${probe}`;

if (process.argv.includes('--removed')) {
  for (const route of ['adapter', 'browser', 'redis']) {
    const reply = await request(`${WEB}/api/spike/${route}`, { auth: true, body: { action: 'read' } });
    check(`web ${route} diagnostic route rejects the old token`, reply.status === 404, `HTTP ${reply.status}`);
  }
  for (const kind of ['redirect', 'delay', 'sink']) {
    const reply = await request(diagnosticUrl(kind, randomUUID()), { method: 'GET' });
    check(`target ${kind} diagnostic endpoint is closed`, reply.status === 404, `HTTP ${reply.status}`);
  }
  finish();
}

/** On a hosted run the counts must exist and return to zero. Windows has no /proc to count. */
function checkProcesses(name, processes) {
  const { before, during, after } = processes ?? {};
  const detail = `before ${before}, during ${during}, after ${after}`;
  if (rehearsal && before === null) {
    console.log(`SKIP  ${name}: browser process count  (not available on this OS)`);
    return;
  }
  const returned = rehearsal ? after <= before : before === 0 && after === 0;
  check(
    `${name}: browser processes appear and then go away`,
    [before, during, after].every(Number.isInteger) && during > before && returned,
    detail,
  );
}

if (!rehearsal) {
  const web = await request(`${WEB}/api/health`, { method: 'GET' });
  check('web health ok and paused', web.status === 200 && web.body?.status === 'ok' && web.body?.paused === true, `HTTP ${web.status}`);
}
const health = await request(`${TARGET}/api/health`, { method: 'GET' });
check('target health ok', health.status === 200 && health.body?.status === 'ok', `HTTP ${health.status}`);
const anonymous = await request(`${WEB}/api/spike/adapter`, { body: { action: 'redirect', probe: randomUUID() } });
check('adapter route hidden without token', anonymous.status === 404, `HTTP ${anonymous.status}`);

// Positive control for the log check: a direct request to the sink must show up in target logs.
const controlProbe = randomUUID();
const control = await request(diagnosticUrl('sink', controlProbe), { method: 'GET' });
check('target diagnostics enabled (direct sink control request)', control.status === 200, `HTTP ${control.status}`);
if (control.status !== 200) finish();

const EXPECTED = {
  redirect: [{ name: 'redirect', code: 'TARGET_BLOCKED', redirectsDenied: 1, minMs: 0 }],
  timeout: [
    { name: 'navigation-timeout', code: 'TARGET_TIMEOUT', redirectsDenied: 0, minMs: 3_000 },
    { name: 'deadline', code: 'DEADLINE_EXCEEDED', redirectsDenied: 0, minMs: 3_000, closedByAdapter: true },
  ],
  cancel: [{ name: 'cancellation', code: 'CANCELLED', redirectsDenied: 0, minMs: 3_000, closedByAdapter: true }],
};
const probes = {};

for (const [action, expectations] of Object.entries(EXPECTED)) {
  const probe = randomUUID();
  probes[action] = probe;
  const reply = await adapter({ action, probe });
  if (reply.status !== 200) {
    check(`${action} check ran`, false, `HTTP ${reply.status} ${reply.body?.code ?? reply.error ?? ''}`);
    if (reply.status === 404) finish();
    continue;
  }
  const { runtime, cases } = reply.body;
  console.log(`      runtime: node ${runtime.nodeVersion}, ${runtime.platform}, serverless ${runtime.serverless}, instanceRun ${runtime.instanceRun}`);
  for (const expected of expectations) {
    const found = cases.find((entry) => entry.name === expected.name) ?? {};
    check(
      `${expected.name}: fails as ${expected.code}`,
      found.code === expected.code &&
        found.redirectsDenied === expected.redirectsDenied &&
        found.elapsedMs >= expected.minMs &&
        // Well under the target's 20 s delay, so the limit and not the reply ended it.
        found.elapsedMs < 18_000,
      `code ${found.code} at ${found.stage}, ${found.elapsedMs} ms, redirects denied ${found.redirectsDenied}, chromium ${found.browserVersion}`,
    );
    check(
      `${expected.name}: page closed and browser disconnected`,
      found.browsersLaunched === 1 &&
        found.browsersConnected === 0 &&
        found.browserOpen === false &&
        found.pagesOpened === 1 &&
        found.pagesOpen === 0 &&
        (expected.closedByAdapter === undefined || found.closedByAdapter === expected.closedByAdapter),
      `pages ${found.pagesOpened} opened / ${found.pagesOpen} open, browsers connected ${found.browsersConnected}, closed by adapter itself ${found.closedByAdapter}`,
    );
    checkProcesses(expected.name, found.processes);
    check(`${expected.name}: a new browser launches afterwards`, found.followUpLaunch === true);
  }
}

// One adapter run against a synthetic challenge (preset A of the editor), created here.
const created = await request(`${TARGET}/api/challenges`, {
  body: {
    goldDiscountBps: 1000,
    bulkThresholdCents: 15000,
    bulkDiscountBps: 500,
    weekendGoldBonusBps: 800,
    internationalSurchargeCents: 500,
    internationalExcludesDiscounts: false,
    discountCapBps: 2000,
  },
});
const challengeUrl = created.body?.challengeUrl;
if (created.status !== 201 || typeof challengeUrl !== 'string' || !challengeUrl.startsWith(`${TARGET}/challenge/`)) {
  check('synthetic challenge created', false, `HTTP ${created.status}`);
  finish();
}
check('synthetic challenge created', true);
const challengeToken = challengeUrl.slice(`${TARGET}/challenge/`.length);
const mentionsChallenge = (text) => text.includes(challengeToken) || text.includes('/challenge/');

const inspected = await adapter({ action: 'inspect', challengeUrl });
const snapshot = inspected.body?.result?.snapshot;
if (!snapshot) {
  check('adapter inspection', false, `HTTP ${inspected.status} ${inspected.body?.result?.code ?? inspected.body?.code ?? ''}`);
  finish();
}
check(
  'adapter inspection finds four fields, one action and one output',
  snapshot.fields.length === 4 && snapshot.actions.length === 1 && snapshot.outputs.length === 1,
);

// Test-supplied mapping, built here from the visible labels. Production code holds none.
const idOf = (list, label) => list.find((entry) => entry.label === label)?.id ?? 'missing';
const mapping = {
  amountCents: idOf(snapshot.fields, 'Cart amount (USD)'),
  membership: idOf(snapshot.fields, 'Membership'),
  region: idOf(snapshot.fields, 'Region'),
  weekend: idOf(snapshot.fields, 'Weekend order'),
  actionId: idOf(snapshot.actions, 'Calculate quote'),
  outputId: idOf(snapshot.outputs, 'Final price'),
};
const read = (path) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));
const model = read('fixtures/example-rule-model.json');
const cases = [
  ...read('fixtures/rule-engine-cases.json'),
  // A different order with the same price as the first one.
  { input: { amountCents: 9500, membership: 'standard', region: 'international', weekend: false }, expectedCents: 10000 },
];

const ran = await adapter({
  action: 'run',
  challengeUrl,
  mapping,
  inputs: cases.map((entry) => entry.input),
  // The second is the correct model; the first lacks the cap and must rank below it.
  candidates: [{ model: { ...model, discountCapBps: null } }, { model }],
});
const result = ran.body?.result;
if (!result?.ok) {
  check('adapter run', false, `HTTP ${ran.status} ${result?.code ?? ran.body?.code ?? ''}`);
  finish();
}
const { runtime } = ran.body;
const prices = result.batch.results.map((entry) => entry.actualCents);
check(
  `adapter run observes ${cases.length} expected prices through the UI`,
  result.batch.status === 'COMPLETED' && JSON.stringify(prices) === JSON.stringify(cases.map((c) => c.expectedCents)),
  `status ${result.batch.status} ${result.batch.stopReason ?? ''}, prices ${prices.join(',')}`,
);
check(
  'adapter repeat submits again and gets the same price',
  result.repeat.status === 'COMPLETED' &&
    result.repeat.attemptsUsed === 1 &&
    result.repeat.results[0]?.actualCents === cases[0].expectedCents &&
    result.observations.length === cases.length + 1 &&
    result.observations.every((observation) => observation.status === 'OK'),
  `${result.observations.length} observations`,
);
const ranked = result.ranking.ok ? result.ranking.value.ranked : [];
check(
  'run evidence scores the test-supplied candidates',
  ranked[0]?.proposalIndex === 1 &&
    ranked[0].score.exactMatches === cases.length &&
    ranked[0].score.total === cases.length &&
    ranked[1]?.score.exactMatches < cases.length,
  ranked.map((entry) => `candidate ${entry.proposalIndex}: ${entry.score.exactMatches}/${entry.score.total}`).join('; '),
);
const d = result.diagnostics;
check(
  'adapter run leaves no page or browser open and denied no redirect',
  d.launches === 1 && d.browserOpen === false && d.pagesOpen === 0 && result.browsersConnected === 0 && d.redirectsDenied === 0,
  `blocked requests ${d.blockedRequests}`,
);
checkProcesses('adapter run', result.processes);
check('no reply names the challenge', !mentionsChallenge(inspected.text) && !mentionsChallenge(ran.text));
console.log(
  `      run: node ${runtime.nodeVersion}, chromium ${result.browserVersion}, session ${result.totalMs} ms, ` +
    `observation ms ${result.observations.map((o) => o.durationMs).join(',')}`,
);

console.log(`
Where this ran: ${rehearsal ? 'LOCAL REHEARSAL (not Vercel evidence)' : 'hosted deployments'}

LOG CHECK (target project runtime logs; search by probe ID only: other log lines hold request paths)
  redirect probe     ${probes.redirect}
      expect target_diag_redirect and NO target_diag_sink
  control probe      ${controlProbe}
      expect target_diag_sink (shows a sink request would have been logged)
  timeout probe      ${probes.timeout}
      expect target_diag_delay (twice)
  cancel probe       ${probes.cancel}
      expect target_diag_delay (once)`);
finish();
