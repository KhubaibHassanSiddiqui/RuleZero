import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// `server-only` throws outside a React Server build; tests replace it with an empty module.
const alias = { 'server-only': fileURLToPath(new URL('./test-support/server-only.ts', import.meta.url)) };

function project(name: string, include: string[], testTimeout = 5_000, setupFiles: string[] = []) {
  // envDir: false so ordinary tests never read any .env file.
  return {
    envDir: false as const,
    resolve: { alias },
    test: { name, include, testTimeout, setupFiles, environment: 'node' as const },
  };
}

export default defineConfig({
  test: {
    projects: [
      project('unit', ['apps/*/tests/unit/**/*.test.ts']),
      project('integration', ['apps/*/tests/integration/**/*.test.ts']),
      // Real local Chromium; run by `pnpm test:e2e` after `playwright install chromium`.
      // These files serve and call over real local sockets while Chromium runs beside them.
      project('browser', ['apps/web/tests/browser/**/*.test.ts'], 60_000, ['./test-support/local-network.ts']),
      // Compiles and runs generated sources with real C#, TypeScript, Python and Java toolchains.
      project('parity', ['apps/web/tests/parity/**/*.test.ts'], 60_000),
      // Opt-in only (pnpm test:redis:live). Never part of `pnpm test` or CI.
      project('redis-live', ['apps/web/tests/live/**/*.test.ts']),
    ],
  },
});
