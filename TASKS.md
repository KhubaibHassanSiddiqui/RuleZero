# Implementation task tracker — v2 (Vercel + Claude Code)
Read CLAUDE.md and PROMPT.md. Only check tasks with actual evidence. G0–G5 in docs/09-testing.md. 24h target; adjust scope, not security. Update IMPLEMENTATION_STATUS.md after each phase.

## Phase 0 — foundation and hosted spike (3h)
- [x] P0.1 pnpm workspace, Next.js apps/web and apps/target, TS strict, Zod/contract validator, lint/test/build scripts, CI, server-only env validation, ignore secrets, fixed target form spike and health endpoints.
  - Evidence: local gate plus green `ci` and `secret-scan` runs on `330232d` (IMPLEMENTATION_STATUS.md). Hosted checks belong to P0.2/P0.3.
- [x] P0.2 Public personal repo and two Vercel roots, production origins, Fluid Compute/maxDuration, Marketplace Redis permission/quota and atomic lease/budget prototype; production paused by default. Prove separate invocations see same durable state. No model until budget admission wired or explicit tiny tracked owner smoke.
  - Evidence: two Vercel projects; web health 200 paused; `verify:g0` 15/15 on `0c54457` (admission, limits, persistence, cross-instance contention). Redis permission, 500k monthly commands, eviction off and Fluid Compute owner-confirmed. Real execute-route duration deferred to Phase 4.
- [x] P0.3 Local `/models` and approved tiny live smoke, exact aliases/usage/caps, verified price or explicitly approved call-cap; configure dev/judging/total ledger. No real key in prompts. Actual Vercel Chromium launch and form click, bundle compatibility and cleanup. If blocked, bounded retry then explicit API-only fallback; G0.
  - Evidence: exact aliases, one Haiku and one Sonnet smoke, hosted Chromium click-through; ledger configured as owner-approved call caps in env (Redis counters and cost estimator are Phase 3/4). Hosted redirect and cancel checks deferred to Phase 2; Vercel gateway call to Phase 3. G0 passed.

## Phase 1 — synthetic target (2h)
- [x] P1.1 Independent oracle, editor with bounded configs, immutable AES-GCM challenge token, expiry/tamper tests, server-only key, no config leak. Three synthetic presets and custom config.
  - Evidence: local gate, run before the Phase 1 commit: unit 137/137, integration 54/54, E2E 12/12, build and secret scans (IMPLEMENTATION_STATUS.md "Phase 1 evidence"). CI later succeeded on `88546e9`.
- [x] P1.2 Accessible target form and quote endpoint, pending/result completion signal, no side effects. Browser never editor; incognito target tests; G1.
  - Evidence: form, endpoint, completion signal, keyboard and 390 px checks in clean local Chromium contexts; the existing web browser policy blocks the editor; CI green on `88546e9`; owner-reported private-window check of the deployed target passed. G1 passed. The Phase 2 BrowserPort policy must also exclude `/editor` and `/api/challenges`.

## Phase 2 — deterministic core (3h)
- [x] P2.1 RuleModel/contract parity, exact integer arithmetic and validation fixtures/negative tests.
  - Evidence (local only): unit 353/353 and integration 64/64 including parity (IMPLEMENTATION_STATUS.md "Phase 2 local evidence"). Branch coverage not measured.
- [x] P2.2 Browser port/allowlist, visible UI snapshot, locator mapping, experiment batch, cleanup/timeouts, actual observations; API fallback separate if needed.
  - Evidence: local gate and CI on `eeefb94`; owner-run `verify:phase2` 28/28 on Vercel (redirect blocking, cleanup after timeout, deadline and cancellation, one adapter run), matching owner-supplied log lines, removal 6/6 (IMPLEMENTATION_STATUS.md "Phase 2 hosted checks"). API fallback not built.
- [x] P2.3 Dedupe, candidate scoring, optional boundary/disagreement, immutable evidence, real target integration test.
  - Evidence (local only): experiment and scoring tests; integration test against the built LegacyMart through its UI. Optional boundary search and disagreement not built.

## Phase 3 — agents (4h)
- [x] P3.1 Server-only LiteLLM adapter, model routing Haiku/Sonnet, max_tokens, structured decisions, sanitized usage, no auto retry; fake adapter tests and Redis pre-dispatch reservation already active for real calls.
  - Evidence: offline tests and CI on `86912ea`; owner-run real-Redis ledger check (ledger Lua unchanged since); hosted run 3 with 9 calls reserved and settled through the ledger, assigned aliases and complete usage (IMPLEMENTATION_STATUS.md "G2: PASSED").
- [x] P3.2 Discovery -> Experiment -> Hypothesis -> Adversarial -> revision with actual observations, bounded loops/deadline, cancellation; independent freeze and holdout core.
  - Evidence: offline limit, cancellation and failure tests; falsify-and-revise on a test-only UI; hosted run 3 with 6 real counterexamples, 1 revision, freeze and 30/30 holdout on one challenge. Cancellation and deadline were tested offline only.
- [x] P3.3 One approved real run, log real counterexample/revision if found, actual metrics; G2. No more paid debugging until offline failure reproduced.
  - Evidence: **G2 PASSED** on live run 3 (`86912ea`). It was the third approved run: runs 1 and 2 failed and were reproduced offline before the next one. Reliability concerns remain open. The temporary entry point is still to be disabled.

## Phase 4 — durable backend (3h)
- [x] P4.1 Complete Redis repository/lease scripts, owner sessions, idempotency, global/phase accounting, stale recovery and cancellation race tests. No memory-based production quota.
  - Evidence: offline concurrency, failure and security tests; owner-run real-Redis verification (ledger 28/28, run state 38/38; contention from one process, not separate instances). A late-fence admission defect was found in review and fixed with a regression test.
- [x] P4.2 HTTP create/execute/GET/events/cancel/compare/export, held invocation, independent polling, error handling. No background worker.
  - Evidence: local end-to-end over HTTP (real Chromium and LegacyMart, scripted model, emulated Redis); 30/30 hosted checks while paused. Execute, compare and held polling are **not** shown on the deployment.
- [x] P4.3 Holdout (fresh context, unseen, frozen hash), manual compare, JSON evidence export, actual independent score and failure cases; G3.
  - **G3 passed 2026-11-30 by owner decision** on hosted evidence; see IMPLEMENTATION_STATUS.md "G3: PASSED". The state note below is history.
  - Phase 4 state (2026-11-28): P4.1-P4.3 are built with offline tests only (emulated Redis, scripted model). The real-Redis verification passed on its second run (owner-run). **Unchecked:** no executing run is shown hosted, G3 is not passed. P4.3 stays unchecked: its G3 gate is not passed. The owner closed Phase 4 on 2026-11-29 with this carried forward; see IMPLEMENTATION_STATUS.md "Phase 4 close-out".

## Phase 5 — premium frontend (4h)
- [x] P5.1 Landing/target setup, responsive shell, dark design tokens, accessible controls.
  - Evidence (local only): UI tests of the three entry paths, paused and unavailable states, keyboard use and layout at 390, 1024, 1440 and 200% zoom widths (IMPLEMENTATION_STATUS.md "Phase 5").
- [x] P5.2 Run progress, actual timeline with alias, evidence, model versions, usage, live state polling and reconnect.
  - Evidence (local test doubles only): journey, reload, broken-execute and read-failure UI tests, and unit tests of polling and views. No hosted executing run. Discovered UI fields are not shown: the API does not publish them.
- [x] P5.3 Verification and comparison, copy/export, partial/busy/error/cancelled states, 1440/1024/390 widths and keyboard QA; G4 UI.
  - Evidence (local test doubles only): **G4 UI passed on local evidence**, with an open intermittent failure in `api-http.test.ts` (full `test:e2e` failed 2 of 3 runs on the final code; the third passed). Update: the `api-http.test.ts` cause was found and fixed in test setup; a second intermittent failure in `adapter-lifecycle.test.ts` is open (IMPLEMENTATION_STATUS.md "Phase 5"). Pushed 2026-11-29; `ci` first failed at `verify:client`, then passed every step on `ef5e17d`; hosted GET-only checks 16/16 while paused (IMPLEMENTATION_STATUS.md "Phase 5 close-out"). Screen reader, other browsers and real devices not tested. G3 stays not passed.

## Phase 5B — portable source generation (owner-requested extension)
- [x] P5B.1 Deterministic C#, TypeScript, Python and Java generators over the whole rule language, with model identity check and typed refusal.
  - Evidence (local): unit tests (`codegen.test.ts`, 46) and strict parity, 408,000 of 408,000 reference prices per language (IMPLEMENTATION_STATUS.md "Phase 5B"). Python 3.10 not run.
- [x] P5B.2 Generated code tab, copy, single and ZIP downloads, honest verification states.
  - Evidence (local test doubles only): 11 UI tests and screenshots at 1440, 1024 and 390 px.
- [x] P5B.3 Parity and the gate green in CI on the pushed commit; unpaid hosted checks.
  - Evidence: `ci` run 46251737735 green on `7d646d9`, every step including `test:parity`; first run on `f09ccb6` failed on a fault in one new UI test, since fixed. GET-only hosted checks passed; the tab was not operated on the deployment (IMPLEMENTATION_STATUS.md "Phase 5B close-out").

## Phase 6 — release hardening (3h)
See IMPLEMENTATION_STATUS.md "Phase 6 task state" (2026-11-30). A task is checked only when all of its evidence exists. At `7ff0e63` neither app's source tree holds a route named in P6.0; P6.0 stays unchecked until the deployment is checked and the owner confirms privately that the obsolete variables are deleted.
- [x] P6.0 **Blocking:** remove the Phase 0 diagnostic routes, their token gate and dependent tests; delete `SPIKE_TOKEN` from Vercel. No release while `apps/web/app/api/spike/` exists.
  - Evidence (2026-11-30): no tracked file under a removed route; 9 removed routes answered 404 on `b3a6176`; the owner confirmed in Vercel that the obsolete variables are gone (owner-reported).
  - Includes the temporary Phase 3 owner pause exception, its `OWNER_RUN_*` variables and any paid entry point.
  - Phase 4: this code is removed from the working tree (owner decision D14), deployed; the hosted checks got 404 for the removed routes they probe.
  - Includes the Phase 2 diagnostics: the adapter route, `apps/target/app/api/diagnostics/`, `TARGET_DIAGNOSTICS` and the verifier (full list in IMPLEMENTATION_STATUS.md "Release blockers").
- [x] P6.0b **Blocking:** public paid execution stays disabled until atomic cost reservation, settlement, fencing and reconciliation are implemented and tested (P3.1, P4.1).
  - Evidence: offline tests; owner-run real-Redis verification; hosted counters matching the runs checked, including a cancellation refund and an interrupted run charged in full. Cost mode is the owner-approved call cap: calls and tokens are reserved atomically, money is not capped by the app. Public execution is still paused.
- [x] P6.1 Negative security, lease/budget/rate limits, no secrets/hidden config, CI and both builds. Fix critical/high defects; G4.
  - **G4 passed 2026-11-30 by owner decision**, with gaps accepted; see IMPLEMENTATION_STATUS.md "G4 and G5: PASSED".
- [x] P6.2 Production incognito full workflow, three fresh challenges if dev allowance permits, actual scorecard and rollback/redeploy check; G5. No invented benchmark. Budget safety overrides additional tests, document coverage shortfall.
  - **G5 passed 2026-11-30 by owner decision**, with gaps accepted; see IMPLEMENTATION_STATUS.md "G4 and G5: PASSED".
- [x] P6.3 Reconcile spend, switch production to judging with approved cap, verify public repository and stable URL; record commit and known limitations.
  - Evidence (2026-11-30): spend consistent and judging active (owner-reported); live health unpaused, run routes reachable, repository public (by request); commit `061b4a3`. See IMPLEMENTATION_STATUS.md "Judge access, public test, spend check and rollback".

## Phase 7 — judging (2h)
- [ ] P7.1 Final self-serve blind challenge and fresh manual comparison, actual balance check; review release gate, optional real labeled replay.
- [ ] P7.2 Prepare <=600-character summary and 30-second pitch, submit GitHub + Vercel production URL, keep available through judging; key expiry approximately 29 Dec.
- [ ] P7.3 If all P0 passed and spare time/budget, behavioral diff (no extra paid calls if comparing saved evidence); otherwise future roadmap.
  - 2026-11-30: not wanted by the owner; listed as roadmap only. P7.2 text is prepared in docs/19-submission.md; unchecked until the owner submits.

Stretch only: second workflow, fair equal-budget baseline benchmark, downloadable source tests, production enterprise connectors. No arbitrary sites or CAPTCHA bypass.
