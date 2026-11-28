// TEMPORARY. OWNER-RUN client for the one approved live run. Remove before public release.
//   pnpm owner:run preflight   checks readiness; no completion, nothing consumed
//   pnpm owner:run run         THE PAID RUN, once per approval
//   pnpm owner:run cancel      refuses later model calls of the run
//   pnpm owner:run closed      afterwards: proves the old token opens nothing
// Run it in your own terminal. The token and the challenge URL are read as hidden input, sent only
// to the fixed web origin and never printed or written. Results go to a folder outside the
// repository: a shareable evidence file, and a private file holding the cost figures.
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';

const HOSTED = 'https://rulezero-web.vercel.app';
const LOCAL = /^http:\/\/localhost:\d{1,5}$/;
const ACTIONS = ['preflight', 'run', 'cancel', 'closed'];
const TOKEN = /^[A-Za-z0-9_-]{32,256}$/;
const ASSIGNED = {
  discovery: 'claude-haiku',
  experiment: 'claude-haiku',
  hypothesis: 'claude-sonnet-5-5',
  adversarial: 'claude-sonnet-5-5',
};
const repoRoot = resolve(import.meta.dirname, '..', '..');

function fail(message) {
  console.error(`owner-run: ${message}`);
  process.exit(1);
}

const action = process.argv.slice(2).find((argument) => argument !== '--');
if (!ACTIONS.includes(action)) fail(`usage: pnpm owner:run <${ACTIONS.join('|')}>`);

// An override exists only for a local rehearsal; any other host is refused.
const origin = process.env.OWNER_RUN_ORIGIN ?? HOSTED;
const rehearsal = LOCAL.test(origin);
if (origin !== HOSTED && !rehearsal) fail('OWNER_RUN_ORIGIN may only be a localhost origin.');
if (process.env.CI && !rehearsal) fail('refusing to run against the hosted app in CI.');

// Piped input would leave the secret in a command line or a file, so only a rehearsal may pipe.
const interactive = Boolean(process.stdin.isTTY);
if (!interactive && !rehearsal) fail('run this in your own terminal: input must be typed or pasted.');

let piped;
async function pipedLine() {
  if (!piped) {
    let text = '';
    for await (const chunk of process.stdin) text += chunk;
    piped = text.split(/\r?\n/);
  }
  return piped.shift() ?? '';
}

/** Reads one line. When `hidden`, nothing typed or pasted is echoed. */
async function ask(prompt, { hidden }) {
  process.stdout.write(`${prompt}: `);
  if (!interactive) {
    process.stdout.write('\n');
    return (await pipedLine()).trim();
  }
  return new Promise((done) => {
    let value = '';
    process.stdin.setEncoding('utf8');
    process.stdin.setRawMode(true);
    const listen = (chunk) => {
      for (const character of chunk) {
        if (character === '\r' || character === '\n') {
          process.stdin.off('data', listen);
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdout.write('\n');
          done(value.trim());
          return;
        }
        if (character === '\u0003') {
          process.stdin.setRawMode(false);
          process.stdout.write('\n');
          process.exit(130);
        }
        if (character === '\b' || character === '\u007f') value = value.slice(0, -1);
        else if (character >= ' ') {
          value += character;
          if (!hidden) process.stdout.write(character);
        }
      }
    };
    process.stdin.on('data', listen);
    process.stdin.resume();
  });
}

async function send(path, { method = 'POST', body, token, timeoutMs }) {
  try {
    const response = await fetch(`${origin}${path}`, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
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
    return { status: response.status, text, body: json, error: null };
  } catch (error) {
    // The class name only: a message can contain a URL.
    return { status: 0, text: '', body: null, error: error instanceof Error ? error.name : 'unknown' };
  }
}

const line = (label, passed) => console.log(`${passed ? 'PASS' : 'FAIL'}  ${label}`);

if (action === 'closed') {
  const token = await ask('OWNER_RUN_TOKEN you used (hidden)', { hidden: true });
  if (!TOKEN.test(token)) fail('that is not a token of the expected form.');
  const health = await send('/api/health', { method: 'GET', timeoutMs: 30_000 });
  const results = [health.status === 200 && health.body?.paused === true];
  line(`web health is 200 and paused (HTTP ${health.status})`, results[0]);
  // Harmless even if the route were still open: this target is refused before any admission.
  const challengeUrl = 'https://invalid.example/none';
  for (const body of [{ action: 'preflight', challengeUrl }, { action: 'run', challengeUrl }, { action: 'cancel' }]) {
    const answer = await send('/api/owner-run', { body, token, timeoutMs: 30_000 });
    const shut = answer.status === 404 && answer.text === '';
    results.push(shut);
    line(`${body.action} with the old token is 404 and empty (HTTP ${answer.status})`, shut);
  }
  const failed = results.filter((passed) => !passed).length;
  console.log(`\nowner-run closed: ${results.length - failed} passed, ${failed} failed`);
  console.log('A 404 does not by itself prove that the variables were deleted: check them in Vercel.');
  process.exit(failed === 0 ? 0 : 1);
}

const token = await ask('OWNER_RUN_TOKEN (hidden)', { hidden: true });
if (!TOKEN.test(token)) fail('that is not a token of the expected form.');

if (action === 'cancel') {
  const answer = await send('/api/owner-run', { body: { action }, token, timeoutMs: 30_000 });
  console.log(`HTTP ${answer.status}  outcome: ${String(answer.body?.outcome ?? answer.error ?? 'none')}`);
  console.log('A call already in flight finishes. To block dispatch directly, set the ledger pause flag.');
  process.exit(answer.body?.outcome === 'OK' ? 0 : 1);
}

const challengeUrl = await ask('Challenge URL (hidden)', { hidden: true });
let challengeToken = '';
try {
  challengeToken = new URL(challengeUrl).pathname.split('/').at(-1) ?? '';
} catch {
  fail('that is not a URL.');
}
if (challengeToken.length < 12) fail('that URL does not look like a challenge link.');

if (action === 'run') {
  console.log('This makes PAID model calls, and the approval can be used once only.');
  if ((await ask('Type RUN to continue', { hidden: false })) !== 'RUN') fail('not confirmed; nothing was sent.');
}

const answer = await send('/api/owner-run', {
  body: { action, challengeUrl },
  token,
  timeoutMs: action === 'run' ? 300_000 : 90_000,
});

if (answer.status === 0) {
  fail(
    action === 'run'
      ? `no reply (${answer.error}). Do NOT run again. Look for the "owner_run" line in the web log.`
      : `no reply (${answer.error}).`,
  );
}
if (answer.text.includes(token) || answer.text.includes(challengeToken)) {
  fail('leak check failed: the reply holds the token or the challenge. Nothing was written.');
}
if (answer.status !== 200 || !answer.body) {
  const { code, blockers, invalid, finalize } = answer.body ?? {};
  console.log(`HTTP ${answer.status}`);
  console.log(JSON.stringify({ code, blockers, invalid, finalize }));
  process.exit(1);
}

if (action === 'preflight') {
  const { ready, checks, blockers, controls, targetCode } = answer.body;
  for (const [name, passed] of Object.entries(checks)) line(name, passed === true);
  if (blockers.length > 0) console.log(`blockers: ${blockers.join(', ')}`);
  if (controls) console.log(`controls seen: ${controls.fields} fields, ${controls.actions} action, ${controls.outputs} output`);
  if (targetCode) console.log(`target: ${targetCode}`);
  console.log(`\nowner-run preflight: ${ready ? 'READY' : 'NOT READY'} (no completion was requested)`);
  process.exit(ready ? 0 : 1);
}

const { report, run, ledger } = answer.body;

/** Cost figures never enter the shareable file. */
const withoutCost = (value) => {
  if (Array.isArray(value)) return value.map(withoutCost);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      key === 'cost' || key === 'costMicrousd' ? 'withheld' : withoutCost(child),
    ]),
  );
};

// A rehearsal may redirect the files; a real run always uses the folder in the owner's profile.
const directory = resolve(
  (rehearsal && process.env.OWNER_RUN_OUTPUT_DIR) || join(homedir(), 'rulezero-private'),
);
const inside = relative(repoRoot, directory);
if (!inside.startsWith('..') && !isAbsolute(inside)) fail('refusing to write results inside the repository.');
mkdirSync(directory, { recursive: true });
const stem = join(directory, `owner-run-${String(report.runId).replace(/[^a-f0-9-]/gi, '')}-${Date.now()}`);
const costs = report.dispatches.map(({ correlationId, role, alias, cost }) => ({
  correlationId,
  role,
  alias,
  microUsd: cost?.microUsd ?? null,
}));
const save = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
save(`${stem}-evidence.json`, withoutCost({ report, run, ledger }));
save(`${stem}-private-cost.json`, {
  source: 'gateway-reported response header; NOT reconciled with organizer billing',
  dispatches: costs,
  sumOfKnownMicroUsd: costs.reduce((sum, entry) => sum + (entry.microUsd ?? 0), 0),
  dispatchesWithUnknownCost: costs.filter((entry) => entry.microUsd === null).length,
});

const shown = (value) => (value === null || value === undefined ? 'unknown' : String(value));
console.log(`status: ${report.status}  errorCode: ${report.errorCode ?? 'none'}  finalize: ${ledger.finalize}`);
console.log(`paid dispatches: ${report.dispatches.length}  reported tokens: ${shown(report.usage.totalTokens)}  tokens charged: ${report.tokensCharged}`);
for (const call of report.dispatches) {
  console.log(
    `  ${call.role} ${call.alias} ${call.outcome} rejected=${call.rejection ?? 'no'} tokens=${shown(call.usage.totalTokens)} (out ${shown(call.usage.completionTokens)}, reasoning ${shown(call.reasoningTokens)}) ms=${call.durationMs}`,
  );
  // The outline of a rejected reply: its length, how it began and failing field names. No text.
  const outline = call.rejectedReply;
  if (outline) {
    const braces = `first brace at ${shown(outline.firstBraceAt)}, ends with brace ${outline.endsWithBrace}`;
    console.log(`    reply: ${outline.chars} chars, opening ${outline.opening}, ${braces} ${outline.issues.join(' ')}`.trimEnd());
  }
}
console.log(
  `attempts: training ${report.attempts.training}, fresh adversarial ${report.attempts.adversarialFresh}, total ${report.attempts.total}`,
);
console.log(
  `rounds ${report.rounds}, candidates ${report.candidates.length}, counterexamples ${report.counterexamples.length}, revisions ${report.revisions.length}`,
);
console.log(`frozen model: ${report.frozen?.modelHash ?? 'none'}`);
if (report.frozen) console.log(`  ${report.frozen.statement}`);
const verification = report.verification;
if (verification) {
  const { passed, valid, attempted, targetErrors, accuracy } = verification.summary;
  console.log(
    `holdout: ${passed}/${valid} exact (attempted ${attempted}, target errors ${targetErrors}, missing ${verification.missing}), accuracy ${shown(accuracy)}${verification.lowMatch ? ' LOW MATCH' : ''}`,
  );
} else console.log('holdout: not run');
console.log(`elapsed: ${report.elapsedMs} ms`);

const decisions = report.events.filter((event) => event.type === 'agent_decision').map((event) => event.payload);
const decided = (role, name) => decisions.filter((entry) => entry.role === role && entry.action === name);
const observed = new Set(
  report.events
    .filter((event) => event.type === 'experiment_result' && event.payload.observation.status === 'OK')
    .map((event) => event.payload.correlationId),
);
const ids = report.dispatches.map((call) => call.correlationId);
console.log('\nWhat this evidence shows (checks for gate G2, not a gate decision):');
line('1. an experiment batch chosen by the model was observed', decided('experiment', 'propose_batch').some((d) => observed.has(d.correlationId)));
line('2. a valid model was scored', report.events.some((event) => event.type === 'candidate_scored'));
line(
  '3. the adversarial agent tested at least one new input',
  decided('adversarial', 'propose_batch').length > 0 && report.challenges.some((entry) => entry.freshProbes > 0),
);
line('4a. the model made the field mapping', decided('discovery', 'select_mapping').length > 0);
line(
  '4b. every call had its assigned alias, its own correlation ID and complete usage',
  report.dispatches.length > 0 &&
    new Set(ids).size === ids.length &&
    report.dispatches.every((call) => ASSIGNED[call.role] === call.alias && call.usageComplete),
);
line('4c. a model was frozen and at least 20 holdout comparisons succeeded', Boolean(report.frozen) && (verification?.summary.valid ?? 0) >= 20);
line('4d. this was the hosted app', !rehearsal);

console.log(`\nShareable: ${stem}-evidence.json`);
console.log(`PRIVATE (costs; do not share or commit): ${stem}-private-cost.json`);
console.log('Disable the entry point now: delete both OWNER_RUN_* variables, redeploy, then run "closed".');
