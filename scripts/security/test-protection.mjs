// Proves the hooks block, using harmless synthetic values in a throwaway repository.
// Values are generated at run time so this public repository never contains them.
// It never touches the real repository, never pushes to a network remote and never uses --no-verify.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const source = resolve(import.meta.dirname, '..', '..');
const sandbox = mkdtempSync(join(tmpdir(), 'rz-hooktest-'));
const repo = join(sandbox, 'repo');
const bare = join(sandbox, 'remote.git').replaceAll('\\', '/');
const otherBare = join(sandbox, 'other.git').replaceAll('\\', '/');
let failures = 0;
let passes = 0;

function sh(args, env = {}) {
  return spawnSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, ...env } });
}
function must(args) {
  const result = sh(args);
  if (result.status !== 0) throw new Error(`setup failed: git ${args.join(' ')}\n${result.stderr}`);
}
function expect(name, result, outcome, secret, ruleId) {
  const output = `${result.stdout}${result.stderr}`;
  const blocked = result.status !== 0 && output.includes('secret-scan BLOCKED');
  const firedExpectedRule = ruleId === undefined || output.includes(ruleId);
  const ok = outcome === 'blocked' ? blocked && firedExpectedRule : result.status === 0;
  const leaked = secret !== undefined && output.includes(secret);
  if (ok && !leaked) passes += 1;
  else failures += 1;
  console.log(`${ok && !leaked ? 'PASS' : 'FAIL'}  ${name}${leaked ? ' (secret printed in output)' : ''}`);
  if (!ok) console.log(output.slice(-1500));
}

const ALPHANUMERIC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const random = (length) => Array.from(randomBytes(length), (b) => ALPHANUMERIC[b % ALPHANUMERIC.length]).join('');
const join_ = (...parts) => parts.join('');

const samples = [
  ['LiteLLM key', 'rulezero-litellm-key', join_('s', 'k-', random(24))],
  ['LiteLLM env assignment', 'rulezero-secret-assignment', join_('LITELLM_', 'API_KEY=', random(32))],
  ['Redis REST token', 'rulezero-secret-assignment', join_('UPSTASH_REDIS_REST_', 'TOKEN="', random(40), '"')],
  ['Redis URL with password', 'rulezero-redis-url', join_('redi', 'ss://default:', random(24), '@example.invalid:6379')],
  ['Vercel prefixed token', 'rulezero-vercel-token', join_('vc', 'p_', random(48))],
  ['Vercel legacy token', 'rulezero-vercel-legacy-token', join_('VERCEL_', 'TOKEN=', random(24))],
  ['Signing secret', 'rulezero-secret-assignment', join_('SESSION_SIGNING_', 'SECRET=', randomBytes(32).toString('base64'))],
  ['Owner run token', 'rulezero-secret-assignment', join_('OWNER_RUN_', 'TOKEN=', random(40))],
  ['gitleaks:allow comment is ignored', 'rulezero-litellm-key', join_('s', 'k-', random(24), ' # gitleaks', ':allow')],
];

try {
  mkdirSync(repo, { recursive: true });
  for (const entry of ['.gitleaks.toml', '.gitignore', '.githooks', 'scripts/security']) {
    cpSync(join(source, entry), join(repo, entry), { recursive: true });
  }
  // Sandbox-only allowlist: the local bare repository is the "approved" remote here.
  writeFileSync(join(repo, 'scripts', 'security', 'allowed-remotes.json'), JSON.stringify({ urls: [bare] }));
  must(['init', '-q', '-b', 'main']);
  must(['config', 'user.name', 'Hook Test']);
  must(['config', 'user.email', 'hook-test@example.invalid']);
  must(['config', 'commit.gpgsign', 'false']);
  must(['config', 'core.autocrlf', 'false']);
  must(['init', '-q', '--bare', bare]);
  must(['init', '-q', '--bare', otherBare]);
  must(['config', 'core.hooksPath', '.githooks']);
  must(['update-index', '--add', '--chmod=+x', '.githooks/pre-commit', '.githooks/pre-push']);
  must(['add', '.']);
  expect('clean commit is allowed', sh(['commit', '-q', '-m', 'baseline']), 'allowed');

  const commit = () => sh(['commit', '-q', '-m', 'synthetic']);
  const reset = () => {
    must(['reset', '-q', '--hard', 'HEAD']);
    must(['clean', '-qfdx']);
  };

  for (const [name, ruleId, value] of samples) {
    writeFileSync(join(repo, 'sample.txt'), `${value}\n`);
    must(['add', 'sample.txt']);
    const secret = /[A-Za-z0-9+/]{20,}/.exec(value)?.[0];
    expect(`pre-commit blocks: ${name}`, commit(), 'blocked', secret, ruleId);
    reset();
  }

  writeFileSync(join(repo, '.env.local'), 'PLACEHOLDER=1\n');
  must(['add', '-f', '.env.local']); // synthetic force-add inside the sandbox, to prove it is caught
  expect('pre-commit blocks: force-added ignored env file', commit(), 'blocked');
  reset();

  writeFileSync(join(repo, '.env.web.example'), 'SESSION_SIGNING_SECRET=changeme\n');
  must(['add', '.env.web.example']);
  expect('pre-commit blocks: non-blank secret in env example', commit(), 'blocked');
  reset();

  writeFileSync(join(repo, 'ok.txt'), 'harmless\n');
  must(['add', 'ok.txt']);
  expect('pre-commit fails closed without gitleaks', sh(['commit', '-q', '-m', 'x'], { GITLEAKS_BIN: join(sandbox, 'missing') }), 'blocked');
  reset();

  expect('pre-push allows clean history to approved remote', sh(['push', '-q', bare, 'main']), 'allowed');
  expect('pre-push blocks an unapproved remote', sh(['push', '-q', otherBare, 'main']), 'blocked');

  // Simulate a secret that reached history before hooks existed: commit with hooks unconfigured,
  // then delete it so only history (not the final tree) contains it.
  must(['config', '--unset', 'core.hooksPath']);
  const [, , leaked] = samples[0];
  writeFileSync(join(repo, 'old.txt'), `${leaked}\n`);
  must(['add', 'old.txt']);
  must(['commit', '-q', '-m', 'pre-hook leak']);
  must(['rm', '-q', 'old.txt']);
  must(['commit', '-q', '-m', 'remove file']);
  must(['config', 'core.hooksPath', '.githooks']);
  expect('pre-push blocks a secret deleted later but still in history', sh(['push', '-q', bare, 'main']), 'blocked', leaked);
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}

console.log(`\nsecret protection: ${passes} passed, ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
