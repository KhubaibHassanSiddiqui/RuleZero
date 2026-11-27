import path from 'node:path';
import type { NextConfig } from 'next';

const repoRoot = path.join(import.meta.dirname, '..', '..');

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  // Phase 6 adds the full script/style policy.
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
];

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  outputFileTracingRoot: repoRoot,
  turbopack: { root: repoRoot },
  serverExternalPackages: ['@sparticuz/chromium', 'playwright-core'],
  // The Chromium archives are read at run time, so tracing cannot discover them.
  outputFileTracingIncludes: {
    '/api/spike/browser': ['../../node_modules/.pnpm/@sparticuz+chromium@153.0.0*/node_modules/@sparticuz/chromium/bin/**'],
  },
  headers: () => Promise.resolve([{ source: '/:path*', headers: securityHeaders }]),
};

export default config;
