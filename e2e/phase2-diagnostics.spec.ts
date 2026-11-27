// TEMPORARY. Local rehearsal of the owner's hosted Phase 2 verifier against both built apps.
// It also runs the new adapter from the production bundle. Remove with the diagnostic routes.
// Local results are not evidence about Vercel.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';

const run = promisify(execFile);

test('the hosted Phase 2 verifier passes against the local builds', async () => {
  const environment = {
    ...process.env,
    SPIKE_TOKEN: process.env['RZ_E2E_SPIKE_TOKEN'] ?? '',
    P2_WEB_ORIGIN: 'http://localhost:3000',
    P2_TARGET_ORIGIN: 'http://localhost:3001',
  };
  const outcome = await run(process.execPath, ['scripts/smoke/phase2.mjs'], { env: environment, timeout: 100_000 }).then(
    ({ stdout }) => ({ code: 0, stdout }),
    (error: unknown) => {
      const failed = error as { code?: number; stdout?: string };
      return { code: failed.code ?? -1, stdout: failed.stdout ?? '' };
    },
  );
  console.log(outcome.stdout);
  expect(outcome.stdout).toMatch(/phase2: \d+ passed, 0 failed/);
  expect(outcome.code).toBe(0);
  // The verifier prints no challenge URL and no token.
  expect(outcome.stdout.includes('/challenge/')).toBe(false);
  expect(outcome.stdout.includes(environment.SPIKE_TOKEN)).toBe(false);
});
