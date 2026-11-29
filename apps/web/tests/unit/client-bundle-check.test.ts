// scripts/verify-client-bundle.mjs, run on made-up served files: what it must still flag, and the one
// folder name it may ignore.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** Scans one served script holding `content` beside the string that proves the client was read. */
function scan(content: string, name = 'chunk.js') {
  const folder = mkdtempSync(join(tmpdir(), 'rz-bundle-'));
  folders.push(folder);
  writeFileSync(join(folder, name), `"rulezero.recentRuns";${content}`);
  const run = spawnSync(process.execPath, [resolve('scripts/verify-client-bundle.mjs'), folder], { encoding: 'utf8' });
  return { code: run.status, output: `${run.stdout}${run.stderr}` };
}

const STORE = '/ROOT/node_modules/.pnpm/';
// As a Linux build writes it; pnpm shortens the same folder on Windows.
const NEXT_FOLDER = 'next@16.4.6_@babel+core@7.29.13_@playwright+test@1.63.0_@types+no_eac291310a45fbace0d4a96f4ee26d80';
const SHIM = `o.ab="${STORE}${NEXT_FOLDER}/node_modules/next/dist/compiled/process/";`;

describe('verify-client-bundle', () => {
  it('accepts the build path of the process shim of Next', () => {
    expect(scan(SHIM)).toMatchObject({ code: 0, output: expect.stringContaining('client bundle OK') as string });
  });

  it.each([
    ['the same word elsewhere in that file', `${SHIM}"playwright"`],
    ['another package folder', `"${STORE}playwright-core@1.63.0/node_modules/playwright-core/index.js"`],
    ['the Next folder leading into another package', `"${STORE}${NEXT_FOLDER}/node_modules/playwright-core/x.js"`],
    ['the folder name outside a build path', `"${NEXT_FOLDER}"`],
    ['the name inside the next package', `"${STORE}${NEXT_FOLDER}/node_modules/next/dist/playwright.js"`],
    ['a path split by a quote', `"${STORE}next@1";"playwright/node_modules/next/"`],
  ])('still flags %s', (_label, content) => {
    const result = scan(content);
    expect(result.code).toBe(1);
    expect(result.output).toContain('contains "playwright"');
  });

  it('still flags any other marker, including one beside the shim', () => {
    const result = scan(`${SHIM}"UPSTASH_REDIS_REST_TOKEN"`);
    expect(result.code).toBe(1);
    expect(result.output).toContain('contains "UPSTASH_REDIS"');
  });

  it('still fails on a source map and when the client is not among the files', () => {
    expect(scan(SHIM, 'chunk.js.map').output).toContain('a source map is served');
    const folder = mkdtempSync(join(tmpdir(), 'rz-bundle-'));
    folders.push(folder);
    writeFileSync(join(folder, 'chunk.js'), SHIM);
    const run = spawnSync(process.execPath, [resolve('scripts/verify-client-bundle.mjs'), folder], { encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('nothing was proved');
  });
});
