import path from 'node:path';
import type { NextConfig } from 'next';

const repoRoot = path.join(import.meta.dirname, '..', '..');

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  // Phase 6 adds the full script/style policy.
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
];

// Needed by every route that launches a browser; verify-serverless-trace.mjs checks each one.
const browserRuntimeFiles = [
  '../../node_modules/.pnpm/@sparticuz+chromium@153.0.0*/node_modules/@sparticuz/chromium/bin/**',
  '../../node_modules/.pnpm/playwright-core@1.63.0/node_modules/playwright-core/**',
];

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  outputFileTracingRoot: repoRoot,
  turbopack: { root: repoRoot },
  serverExternalPackages: ['@sparticuz/chromium', 'playwright-core'],
  // Files read at run time, which tracing cannot discover: the Chromium archives, and
  // playwright-core data such as browsers.json. Verified by scripts/verify-serverless-trace.mjs.
  // Any later route that launches a browser needs the same entries.
  outputFileTracingIncludes: {
    // The keys are globs: `*` stands for the run ID segment, whose brackets would otherwise be read
    // as a character class.
    '/api/runs/*/execute': browserRuntimeFiles,
    '/api/runs/*/compare': browserRuntimeFiles,
  },
  headers: () => Promise.resolve([{ source: '/:path*', headers: securityHeaders }]),
};

export default config;
