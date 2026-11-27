# 14 | Vercel-only deployment and Phase 0 spike

## Why this design differs from v1
Vercel Functions are not a persistent server with a local SQLite volume. Current documented Fluid Compute Hobby function max duration is 300 seconds (verify in dashboard); function bundle, memory and CPU limits apply. Vercel Marketplace Redis is durable across invocations. No persistent Chromium session across requests, no background work after returning response. Both app deployments use Vercel; Redis is a managed integration provisioned through Vercel, not an independently hosted app. Confirm this is permitted, available and within your chosen quota. If organizers prohibit all external storage integrations, no reliable public paid-run global accounting with this design; stop and obtain clarification. Do not hide an external worker behind Vercel.

## Setup (manual owner, after code scaffold)
1. Personal GitHub public repository `rulezero`; no company org/repo. Personal Vercel Hobby account per guide. Check available function limits, Fluid Compute enabled, Node version, storage quota and dashboard spend controls. Do not enable paid plans without owner approval. Use GitHub production main branch; preview paid features paused.
2. Import same repo as **LegacyMart target** project, root `apps/target`, Next.js preset, compatible workspace install/build; include outside-root workspace sources only if needed. Configure `TARGET_CHALLENGE_KEY` and `TARGET_PUBLIC_ORIGIN` (actual production short URL; after first deploy set origin/redeploy). Generate key locally with CSPRNG, never paste in Claude. Target gets no LiteLLM or RuleZero Redis credentials. Public target editor/challenge, no Deployment Protection on production. Deploy and test incognito.
3. Import repo as **RuleZero** project, root `apps/web`, Next.js preset, matching Node/pnpm. Create Vercel Marketplace Upstash Redis integration and connect only web project; use official REST URL/token env names or explicitly map integration-provided names. Check free quota including reads/polling, storage and request limits; no assumed unlimited quota. Configure `.env.web.example` variables in production, exact target and web production origins; set session secret. `RUNS_PAUSED=true` until readiness. `BUDGET_PHASE=development` for initial authorized smoke, switch to judging only on release. Do not expose previews to paid traffic; disable key/real runs on preview. If origin not known before first deploy, configure after first deployment and redeploy. Use short stable URL, not preview/build-specific URL.
4. Check `/api/health` returns safe ready/paused status; verify Redis can persist a test key from separate invocations and Lua CAS works under concurrency. Use isolated test keys with TTL, no real budget reset. Run full public flow from incognito only after budget and owner approval. Use Vercel dashboard logs with redaction; don't print env. Use browser DevTools to confirm no credentials or plaintext hidden config in HTML, JS, requests or logs.
5. Git push main for updates after review; both projects redeploy. No destructive schema changes during judging. Redeploy after env changes. Keep stable contest namespace; rollback to previous known-good commit with compatible contracts/state. Pause runs while switching, wait for lease expiry/finish; never delete budget. Verify public URL again after deploy.

## Browser launch spike: first 2 hours, before UI polish
Use `playwright-core` as production browser driver; local Playwright installation for dev/E2E. Candidate `@sparticuz/chromium` full package with compatible Chromium version, no runtime arbitrary download of browser tarballs. Pin actual tested versions; check CPU architecture, package Node requirements and Vercel bundle size/uncompressed limit. Do not assume ordinary `playwright` downloaded browser works in serverless runtime. Avoid full Playwright test/browser distribution in deployed bundle. Next.js `serverExternalPackages` for Chromium/playwright-core if needed and route-specific `outputFileTracingIncludes` for Chromium binary assets; determine correct glob by build output, not guess. Keep Chromium import inside Node server adapter, never client/Edge. For Windows local use installed browser executable from Playwright and local launch options, never serverless Linux binary. Example sketch (test version-specific args):
```ts
import 'server-only';
import { chromium as pw } from 'playwright-core';
// Serverless branch only, after environment detection:
const { default: chromium } = await import('@sparticuz/chromium');
const browser = await pw.launch({
  executablePath: await chromium.executablePath(),
  args: chromium.args,
  headless: true,
  env: sanitizedBrowserEnv,
  timeout: 15_000,
});
try {
  // fresh context, block unapproved navigation/resources, inspect owned form, click and read UI
} finally { await browser.close(); }
```
`sanitizedBrowserEnv` constructed from minimal known runtime requirements (e.g. PATH, HOME/TMPDIR, library paths required by tested package); never spread process.env or include API/Redis/session keys. `/tmp` only for ephemeral browser assets; no persisted business data. If runtime browser disables OS sandbox, do not expand target beyond owned synthetic origin. Do not add stealth/captcha evasion or arbitrary browsing. Test actual deployed bundle, cold launch, 5 consecutive form submissions including repeated result, fresh context, cleanup, block editor/redirect, timeout/cancel. Use a temporary deployment-only smoke path that performs zero AI calls and only fixed safe target; remove or disable before public release. Do not create public paid diagnostic route. Record build size, browser version, latency and result evidence. Confirm execute route actual maxDuration=300, deadline=180, lease TTL=360; if platform lower limit, lower app deadline/experiments or pause UI mode. Prefer batching all training within one browser invocation, fresh holdout context in same invocation.

## Failure decision tree
- If Chromium bundle/tracing/launch fails: one bounded attempt to fix compatible versions/tracing. If still blocked at G0, use known documented target quote API with explicit API-only label and remove UI-only claim; keep four live agents with real tool calls, inference, adversarial and independent verification. No external browser host because user chose Vercel only. Browser support is the major competitive feature, prioritize repairing if remaining time.
- If Redis missing/unapproved: paid public runs remain paused; request organizer guidance; local test fake mode and static evidence do not satisfy live acceptance.
- If LiteLLM connection/model unavailable: verify exact aliases, endpoint, key expiry, network and owner contacts; no alternative personal key or fake live demo.
- If function times out or is interrupted: preserve durable evidence, reconcile expired lease, show PARTIAL/FAILED; don't retry paid work automatically. Lower batch/round size and retry only by explicit new run after diagnosis.
- If cost quota low: pause optional work and adjust judging limit only downward; no login wall; keep truthful result view, contact organizers before key expires.

## Operating until judging ends
Monitor Vercel deployment/Redis usage and organizer key balance/expiry. Keep both production projects and storage active until winners announced; if free quota/expiry insufficient, contact organizer. Do not add unauthenticated paid diagnostics. Verify public GitHub repo and both production URLs in incognito; use stable RuleZero URL for submission. Set Vercel env and local `.env.local` separately, redeploy after changes. Document actual config with redaction, latest tested commit, live validation and known limitations. Recheck after rollback/secret rotation. No claims of availability before verification.
