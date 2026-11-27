// Run after `pnpm build`. Rebuilds only the files Next.js traced for the browser route (keeping the
// pnpm layout and links) in an empty directory, then loads the browser packages there, so a file
// missing from the deployed function fails here first. It cannot prove Chromium launches on Vercel.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';

const repoRoot = realpathSync(resolve(import.meta.dirname, '..'));
const nft = join(repoRoot, 'apps/web/.next/server/app/api/spike/browser/route.js.nft.json');
const traced = JSON.parse(readFileSync(nft, 'utf8')).files.map((file) => resolve(dirname(nft), file));

const isolated = mkdtempSync(join(tmpdir(), 'rz-trace-'));
const mirror = (path) => join(isolated, relative(repoRoot, path));
const links = [];
let copied = 0;
try {
  for (const file of traced) {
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
    if (typeof (core.chromium ?? core.default.chromium).launch !== 'function') throw new Error('no chromium.launch');
    const serverless = await import(${alias('@sparticuz/chromium-')});
    if (typeof serverless.default.executablePath !== 'function') throw new Error('no executablePath');
  `;
  const load = spawnSync(process.execPath, ['--input-type=module', '-e', probe], {
    cwd: join(isolated, 'apps', 'web', '.next', 'server'),
    encoding: 'utf8',
  });
  const archives = new Set(
    traced.filter((file) => file.endsWith('.br') && file.includes('chromium')).map((file) => realpathSync(file)),
  );
  console.log(`trace: ${copied} files rebuilt, ${archives.size} Chromium archives`);
  if (load.status !== 0) {
    const reason = /Cannot find (?:module|package) '[^']*'/.exec(load.stderr)?.[0] ?? load.stderr.slice(0, 600);
    console.error(`trace FAILED: ${reason.replaceAll(isolated, '<isolated>')}`);
    process.exitCode = 1;
  } else if (archives.size < 4) {
    console.error('trace FAILED: serverless Chromium archives are missing.');
    process.exitCode = 1;
  } else {
    console.log('trace OK: playwright-core and @sparticuz/chromium load from traced files only');
  }
} finally {
  rmSync(isolated, { recursive: true, force: true });
}
