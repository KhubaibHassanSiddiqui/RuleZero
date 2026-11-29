// Run after `pnpm build`. Reads every file the web app serves to browsers and fails on anything that
// belongs to the server: Redis, the browser automation, the gateway client, LegacyMart's hidden
// setting names, secret variable names, Node modules, source maps or a target origin fixed at build
// time. It looks for markers, so it shows that these are absent, not that nothing else leaked.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

const root = resolve(import.meta.dirname, '..');
// The optional argument is for this script's own tests; `pnpm verify:client` passes none.
const served = resolve(process.argv[2] ?? join(root, 'apps/web/.next/static'));

const FORBIDDEN = [
  // Storage and its scripts.
  'redis.call',
  '@upstash/redis',
  'upstash.io',
  'rz:v2:',
  // Browser automation.
  'playwright',
  '@sparticuz',
  'chromium.launch',
  // The model gateway.
  'chat/completions',
  'apissidevbuddy',
  'APIConnectionTimeoutError',
  // Server variables. No client code has a reason to name one.
  'LITELLM_',
  'UPSTASH_REDIS',
  'KV_REST_API',
  'SESSION_SIGNING_SECRET',
  'TARGET_CHALLENGE_KEY',
  'TARGET_PUBLIC_ORIGIN',
  'RULEZERO_PUBLIC_ORIGIN',
  // Server modules and Node.
  'node:crypto',
  'node:fs',
  'createHmac',
  'timingSafeEqual',
  '__Host-rz_session',
  // LegacyMart's hidden configuration. `discountCapBps` is not listed: it is also a field of the
  // public rule language, which the web app shows (see e2e/target.spec.ts).
  'goldDiscountBps',
  'bulkThresholdCents',
  'internationalSurchargeCents',
  'weekendGoldBonusBps',
  'aes-256-gcm',
  // A target origin built into the bundle instead of read when a page is rendered.
  'localhost:3001',
  'legacymart.vercel.app',
  'rulezero-target',
];

// The one exception (owner-approved). Next's `process` shim carries the build path of the `next`
// package, and pnpm names that store folder after Next's peers, which include `@playwright+test`.
// It is a folder name, not code. pnpm shortens it on Windows, so only other builds contain it. Only
// that folder name is dropped before matching, and only where the path leads into `next` itself.
const NEXT_STORE_FOLDER = /(\/ROOT\/node_modules\/\.pnpm\/)next@[^/\\"'`\s]+(\/node_modules\/next\/)/g;

if (!existsSync(served)) {
  console.error('client bundle FAILED: not built; run `pnpm build` first');
  process.exit(1);
}

const files = readdirSync(served, { recursive: true })
  .map((name) => String(name).split(sep).join('/'))
  .filter((name) => /\.(js|css|json|html|txt|map)$/.test(name));

const failures = [];
let bytes = 0;
let scripts = 0;
let sawClient = false;
for (const name of files) {
  if (name.endsWith('.map')) failures.push(`${name}: a source map is served`);
  const text = readFileSync(join(served, name), 'utf8');
  bytes += text.length;
  if (name.endsWith('.js')) scripts += 1;
  // A string only this app's client code holds: proof that the right files were read.
  if (text.includes('rulezero.recentRuns')) sawClient = true;
  const lower = text.replace(NEXT_STORE_FOLDER, '$1next$2').toLowerCase();
  for (const marker of FORBIDDEN) {
    if (lower.includes(marker.toLowerCase())) failures.push(`${name}: contains "${marker}"`);
  }
}
if (!sawClient) failures.push('the web client was not found among the served files: nothing was proved');

if (failures.length > 0) {
  for (const failure of failures) console.error(`client bundle FAILED ${failure}`);
  process.exit(1);
}
console.log(
  `client bundle OK: ${files.length} served files (${scripts} scripts, ${bytes} characters) hold none of ${FORBIDDEN.length} server markers`,
);
