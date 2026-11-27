// Fail-closed secret protection used by the Git hooks, CI and developers.
// Dependency-free on purpose: hooks must work before `pnpm install`.
// Usage: node scripts/security/scan.mjs <staged|push|history|tree|env-examples>
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

class BlockedError extends Error {}

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
}

function git(args, options) {
  const result = run('git', args, options);
  if (result.status !== 0) {
    throw new BlockedError(`git ${args[0]} failed: ${(result.stderr ?? '').trim()}`);
  }
  return result.stdout;
}

const repoRoot = git(['rev-parse', '--show-toplevel']).trim();
const configPath = join(repoRoot, '.gitleaks.toml');

function nulList(output) {
  return output.split('\0').filter(Boolean);
}

function findGitleaks() {
  const explicit = process.env.GITLEAKS_BIN;
  // An explicit override that does not work must block, not silently fall back.
  const candidates = explicit ? [explicit] : ['gitleaks'];
  const localAppData = process.env.LOCALAPPDATA;
  if (!explicit && localAppData) {
    const packages = join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    if (existsSync(packages)) {
      for (const name of readdirSync(packages)) {
        if (name.startsWith('Gitleaks.Gitleaks')) candidates.push(join(packages, name, 'gitleaks.exe'));
      }
    }
  }
  const found = candidates.find((candidate) => run(candidate, ['version']).status === 0);
  if (!found) {
    throw new BlockedError('Gitleaks is not available. Install it (winget install Gitleaks.Gitleaks) or set GITLEAKS_BIN.');
  }
  return found;
}

function gitleaks(args, label) {
  if (!existsSync(configPath)) throw new BlockedError('.gitleaks.toml is missing.');
  const result = run(
    findGitleaks(),
    [...args, '--config', configPath, '--redact=100', '--no-banner', '--no-color', '--ignore-gitleaks-allow', '--verbose'],
    { cwd: repoRoot },
  );
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  // Gitleaks can log a git failure and still exit 0, so ERR/FTL lines also block.
  if (result.status !== 0 || /\s(ERR|FTL)\s/.test(output)) {
    process.stderr.write(output);
    throw new BlockedError(`Gitleaks ${label} scan failed (exit ${String(result.status)}).`);
  }
  console.log(`secret-scan: ${label} clean`);
}

const FORBIDDEN_PATHS = [
  /(^|\/)\.env($|\.(?!([a-z]+\.)?example$))/i,
  /\.(pem|key|p12|pfx)$/i,
  /(^|\/)\.(auth|vercel)\//i,
  /(^|\/)\.claude\/settings\.local\.json$/i,
  /(^|\/)(playwright-report|test-results|\.playwright-mcp)\//i,
  /\.(har|trace\.zip)$/i,
  /(^|\/)\.gitleaksignore$/i,
];

function assertAllowedPaths(paths) {
  const bad = paths.filter((path) => FORBIDDEN_PATHS.some((pattern) => pattern.test(path)));
  if (bad.length > 0) throw new BlockedError(`Forbidden file(s): ${bad.join(', ')}`);
}

function assertNoForceAddedFiles() {
  const ignoredButTracked = nulList(git(['ls-files', '-z', '--cached', '--ignored', '--exclude-standard'], { cwd: repoRoot }));
  if (ignoredButTracked.length > 0) {
    throw new BlockedError(`Ignored file(s) were force-added: ${ignoredButTracked.join(', ')}`);
  }
}

// In env example files, only these keys may carry a value, and only a safe one.
const SECRET_KEY = /(KEY|TOKEN|SECRET|PASSWORD|CREDENTIALS?|REDIS_REST_URL|REDIS_URL)$/;
const ENV_EXAMPLE = /(^|\/)\.env(\.[a-z]+)?\.example$/i;

export function envExampleViolations(content) {
  const violations = [];
  for (const [index, line] of content.split(/\r?\n/).entries()) {
    const match = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=(.*)$/.exec(line);
    if (!match) continue;
    const [, name = '', raw = ''] = match;
    if (SECRET_KEY.test(name) && raw.trim() !== '') violations.push(`line ${index + 1}: ${name} must be blank`);
  }
  return violations;
}

function assertEnvExamples(paths, read) {
  for (const path of paths.filter((p) => ENV_EXAMPLE.test(p))) {
    const violations = envExampleViolations(read(path));
    if (violations.length > 0) throw new BlockedError(`${path} is not placeholder-only: ${violations.join('; ')}`);
  }
}

/** Files Git would publish: tracked plus untracked-but-not-ignored. Ignored files are never opened. */
function publishableFiles() {
  return nulList(git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: repoRoot })).filter(
    (path) => existsSync(join(repoRoot, path)) && lstatSync(join(repoRoot, path)).isFile(),
  );
}

function scanTree() {
  const files = publishableFiles();
  assertAllowedPaths(files);
  assertEnvExamples(files, (path) => readFileSync(join(repoRoot, path), 'utf8'));
  const staging = mkdtempSync(join(tmpdir(), 'rz-scan-'));
  try {
    for (const path of files) {
      mkdirSync(dirname(join(staging, path)), { recursive: true });
      copyFileSync(join(repoRoot, path), join(staging, path));
    }
    gitleaks(['dir', staging], `working tree (${files.length} publishable files)`);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function scanStaged() {
  assertNoForceAddedFiles();
  const staged = nulList(git(['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMRT'], { cwd: repoRoot }));
  assertAllowedPaths(staged);
  assertEnvExamples(staged, (path) => git(['show', `:${path}`], { cwd: repoRoot }));
  gitleaks(['git', '--pre-commit', '--staged', '.'], 'staged changes');
}

function scanHistory(revisions = ['--all']) {
  const hasCommits = run('git', ['rev-list', '-n', '1', ...revisions], { cwd: repoRoot }).stdout?.trim();
  if (!hasCommits) {
    console.log('secret-scan: no commits to scan');
    return;
  }
  // Every file name ever committed in these revisions, including later-deleted ones.
  const names = git(['log', '--pretty=format:', '--name-only', '-z', '--diff-filter=ACMRT', ...revisions], { cwd: repoRoot });
  assertAllowedPaths(nulList(names).map((name) => name.replace(/^\n+/, '')));
  // -m also diffs merge commits, so conflict-resolution content cannot hide.
  gitleaks(['git', `--log-opts=-m ${revisions.join(' ')}`, '.'], 'git history');
}

function scanPush(remoteUrl) {
  const { urls } = JSON.parse(readFileSync(join(repoRoot, 'scripts', 'security', 'allowed-remotes.json'), 'utf8'));
  if (!remoteUrl || !urls.includes(remoteUrl)) {
    throw new BlockedError('Push remote is not the approved personal repository (scripts/security/allowed-remotes.json).');
  }
  const refs = readFileSync(0, 'utf8')
    .split('\n')
    .map((line) => line.trim().split(' '))
    .filter((parts) => parts.length === 4);
  const tips = refs.map((parts) => parts[1]).filter((sha) => !/^0+$/.test(sha));
  if (refs.length > 0 && tips.length === 0) return; // ref deletion only
  assertNoForceAddedFiles();
  // Full history reachable from what is being pushed, which covers all outgoing commits.
  scanHistory(tips.length > 0 ? tips : ['--all']);
}

const [mode, ...rest] = process.argv.slice(2);
try {
  if (mode === 'staged') scanStaged();
  else if (mode === 'push') scanPush(rest[1]);
  else if (mode === 'history') scanHistory();
  else if (mode === 'tree') scanTree();
  else if (mode === 'env-examples') {
    assertEnvExamples(publishableFiles(), (path) => readFileSync(join(repoRoot, path), 'utf8'));
    console.log('secret-scan: env examples are placeholder-only');
  } else throw new BlockedError('Unknown mode. Use staged | push | history | tree | env-examples.');
} catch (error) {
  console.error(`secret-scan BLOCKED: ${error instanceof Error ? error.message : 'unexpected error'}`);
  process.exit(1);
}
