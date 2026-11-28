// Run after `pnpm build`. For every API route, rebuilds only the files Next.js traced for it
// (keeping the pnpm layout and links) in an empty directory and loads the built route module there,
// so a file the deployed function needs at start-up but does not have fails here first. For routes
// that launch a browser it also loads the browser packages. It cannot prove that a route answers, or
// that Chromium launches, on Vercel.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';

const repoRoot = realpathSync(resolve(import.meta.dirname, '..'));
const BROWSER_ROUTES = ['api/runs/[id]/execute', 'api/runs/[id]/compare'];
const appDirectory = join(repoRoot, 'apps/web/.next/server/app');

/** Every built API route, so that a new one is checked without being listed here. */
const ROUTES = readdirSync(join(appDirectory, 'api'), { recursive: true })
  .map((name) => `api/${String(name).split(sep).join('/')}`)
  .filter((name) => name.endsWith('/route.js.nft.json'))
  .map((name) => name.slice(0, -'/route.js.nft.json'.length))
  .sort();

/** Nothing of this process's environment reaches a loaded route. */
const PROBE_ENV = Object.fromEntries(
  ['PATH', 'SystemRoot', 'TEMP', 'TMP'].flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])),
);

const run = (probe, cwd) =>
  spawnSync(process.execPath, ['--input-type=module', '-e', probe], {
    cwd,
    encoding: 'utf8',
    env: { ...PROBE_ENV, NODE_ENV: 'production' },
    timeout: 60_000,
  });

function verify(route) {
  const nft = join(appDirectory, route, 'route.js.nft.json');
  const traced = JSON.parse(readFileSync(nft, 'utf8')).files.map((file) => resolve(dirname(nft), file));

  // A broad file pattern in server code makes tracing sweep in sources, tests or local env files.
  const unwanted = traced
    .map((file) => relative(repoRoot, file).split(sep).join('/'))
    .filter((name) => /^apps\/web\/(app|src|tests)\/|(^|\/)\.env(\.|$)|\.tsbuildinfo$/.test(name));
  if (unwanted.length > 0) {
    console.error(`trace FAILED ${route}: ${unwanted.length} files that must not be deployed, e.g. ${unwanted[0]}`);
    process.exitCode = 1;
  }

  const isolated = mkdtempSync(join(tmpdir(), 'rz-trace-'));
  const mirror = (path) => join(isolated, relative(repoRoot, path));
  const links = [];
  let copied = 0;
  try {
    // The route's own entry file is deployed too, though its list does not name it.
    const entry = join(appDirectory, route, 'route.js');
    for (const file of [...traced, entry]) {
      if (relative(repoRoot, file).startsWith('..')) continue;
      const stat = lstatSync(file);
      if (stat.isSymbolicLink()) links.push(file);
      else if (stat.isFile()) {
        mkdirSync(dirname(mirror(file)), { recursive: true });
        copyFileSync(file, mirror(file));
        copied += 1;
      }
    }
    for (const link of links) {
      const target = mirror(realpathSync(link));
      // A link whose target has no traced file is left out, as it would be dangling.
      if (!existsSync(target) || existsSync(mirror(link))) continue;
      mkdirSync(dirname(mirror(link)), { recursive: true });
      symlinkSync(target, mirror(link), lstatSync(target).isDirectory() ? 'junction' : 'file');
    }

    const fail = (load) => {
      const reason = /Cannot find (?:module|package) '[^']*'/.exec(load.stderr)?.[0] ?? load.stderr.slice(0, 600);
      console.error(`trace FAILED ${route}: ${reason.replaceAll(isolated, '<isolated>')}`);
      process.exitCode = 1;
    };

    // What a function does before it can answer anything. Requiring the entry file alone is not
    // enough: Next loads the route's own code lazily, on the first request.
    const loaded = run(
      `
        const { createRequire } = await import('node:module');
        const path = ${JSON.stringify(mirror(entry))};
        try {
          const entry = await createRequire(path)(path);
          // A Next version without this must fail the check rather than skip it.
          if (typeof entry.routeModule?.ensureUserland !== 'function') throw new Error('no way to load the route code');
          await entry.routeModule.ensureUserland();
        } catch (error) {
          process.stderr.write(String(error?.message ?? error).slice(0, 600));
          process.exit(1);
        }
        process.exit(0);
      `,
      join(isolated, 'apps', 'web'),
    );
    if (loaded.status !== 0) {
      fail(loaded);
      return;
    }
    if (!BROWSER_ROUTES.includes(route)) {
      if (unwanted.length === 0) console.log(`trace OK ${route}: the route module loads from traced files only`);
      return;
    }

    // The server chunks import hashed aliases such as "playwright-core-<hash>"; load exactly those.
    const aliases = links
      .map((link) => relative(join(repoRoot, 'apps/web/.next/node_modules'), link).split(sep).join('/'))
      .filter((name) => !name.startsWith('..'));
    const alias = (prefix) => {
      const name = aliases.find((candidate) => candidate.startsWith(prefix));
      if (!name) throw new Error(`no build alias for ${prefix}`);
      return JSON.stringify(name);
    };
    const probe = `
      const core = await import(${alias('playwright-core-')});
      // The named export, as launch.ts reads it.
      if (typeof core.chromium?.launch !== 'function') throw new Error('no chromium.launch');
      const serverless = await import(${alias('@sparticuz/chromium-')});
      if (typeof serverless.default.executablePath !== 'function') throw new Error('no executablePath');
    `;
    const load = run(probe, join(isolated, 'apps', 'web', '.next', 'server'));
    const archives = new Set(
      traced.filter((file) => file.endsWith('.br') && file.includes('chromium')).map((file) => realpathSync(file)),
    );
    console.log(`trace ${route}: ${copied} files rebuilt, ${archives.size} Chromium archives`);
    if (load.status !== 0) {
      fail(load);
    } else if (archives.size < 4) {
      console.error(`trace FAILED ${route}: serverless Chromium archives are missing.`);
      process.exitCode = 1;
    } else if (unwanted.length === 0) {
      console.log(`trace OK ${route}: the route module, playwright-core and @sparticuz/chromium load from traced files only`);
    }
  } finally {
    rmSync(isolated, { recursive: true, force: true });
  }
}

const missing = BROWSER_ROUTES.filter((route) => !ROUTES.includes(route));
if (missing.length > 0) {
  console.error(`trace FAILED: not built: ${missing.join(', ')}`);
  process.exitCode = 1;
}
for (const route of ROUTES) verify(route);
