// The browser tests of the web UI. Each worker starts its own local app (e2e/ui/local-app.ts): the
// real API handlers on test doubles in front of the built web app. Requires `pnpm build`. It has no
// `webServer` entries: each worker starts what it needs.
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
// The local app serves and calls over real local sockets inside the test process.
import './test-support/local-network';

// The handlers are imported into the test process, where `server-only` must resolve to the same empty
// module the unit tests use. The hook acts only in the processes that load this file: unlike a
// NODE_OPTIONS condition, it cannot reach a server process these tests start.
const serverOnlyStub = pathToFileURL(resolve('test-support/server-only.ts')).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'server-only' ? { url: serverOnlyStub, shortCircuit: true } : next(specifier, context),
});

const ci = Boolean(process.env['CI']);

export default defineConfig({
  testDir: 'e2e/ui',
  outputDir: 'test-results/ui',
  forbidOnly: ci,
  retries: 0,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  // No trace, screenshot or video: a page can hold a challenge link.
  use: { ...devices['Desktop Chrome'], trace: 'off', screenshot: 'off', video: 'off' },
  projects: [{ name: 'ui' }],
});
