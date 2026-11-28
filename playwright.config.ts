import { randomBytes } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

// Per-run throwaway values. Set once in the main process; workers inherit them.
process.env['RZ_E2E_TARGET_KEY'] ??= randomBytes(32).toString('base64');

const ci = Boolean(process.env['CI']);

// Defined-but-empty values stop Next.js from loading real ones from an owner's .env.local.
const noSecrets = {
  LITELLM_API_KEY: '',
  UPSTASH_REDIS_REST_URL: '',
  UPSTASH_REDIS_REST_TOKEN: '',
  KV_REST_API_URL: '',
  KV_REST_API_TOKEN: '',
  SESSION_SIGNING_SECRET: '',
  VERCEL: '',
  VERCEL_ENV: '',
  NEXT_TELEMETRY_DISABLED: '1',
};

export default defineConfig({
  testDir: 'e2e',
  // The UI tests have their own configuration: playwright.ui.config.ts.
  testIgnore: 'ui/**',
  forbidOnly: ci,
  retries: 0,
  workers: 1,
  timeout: 120_000,
  reporter: 'list',
  use: { trace: 'off', screenshot: 'off', video: 'off' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  // Requires `pnpm build` first. Existing servers are never reused: they may hold real credentials.
  webServer: [
    {
      command: 'pnpm --filter @rulezero/target start',
      url: 'http://localhost:3001/api/health',
      reuseExistingServer: false,
      env: {
        ...noSecrets,
        TARGET_PUBLIC_ORIGIN: 'http://localhost:3001',
        TARGET_CHALLENGE_KEY: process.env['RZ_E2E_TARGET_KEY'],
        // The one origin the hand-off page may send a link to.
        RULEZERO_PUBLIC_ORIGIN: 'http://localhost:3000',
      },
    },
    {
      command: 'pnpm --filter @rulezero/web start',
      url: 'http://localhost:3000/',
      reuseExistingServer: false,
      env: {
        ...noSecrets,
        TARGET_PUBLIC_ORIGIN: 'http://localhost:3001',
        RUNS_PAUSED: 'true',
      },
    },
  ],
});
