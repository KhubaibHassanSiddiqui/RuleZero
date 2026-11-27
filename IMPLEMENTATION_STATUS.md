# Implementation status — fill during development
Do not mark items done from planned work. No credentials, plaintext judge challenge config, live tokens, customer data or raw model prompts here. Exact gateway spend/balance stays in private owner notes.

| Phase | Status | Commit | Checks/evidence | Blockers |
|---|---|---|---|---|
| 0 | **Complete; G0 PASSED 2026-11-27** (with accepted deferrals) | hosted evidence on `0c54457` | Local gate, CI, `verify:g0` 15/15 and removal 2/2 | See "G0: PASSED" |
| 1 | **Complete; G1 PASSED 2026-11-27** | `88546e9`, pushed | Local gate, CI, owner private-window check | None for Phase 1 |
| 2 | **Complete 2026-11-28** (limitations recorded; no named gate) | `eeefb94`, pushed | Local gate, CI, hosted checks 28/28, removal 6/6 | None for Phase 2; diagnostic code removal blocks release |
| 3 | Not started | — | — | — |
| 4 | Not started | — | — | — |
| 5 | Not started | — | — | — |
| 6 | Not started | — | — | — |
| 7 | Not started | — | — | — |

## Phase 0 final commit (owner-reported, 2026-11-27)
Supplied by the owner at the start of the Phase 1 session; not re-checked in that session, apart from local `main` being at `c28b72b` and matching its `origin/main` tracking ref.
- Final commit `c28b72b` was pushed. `ci` run 46027142444 and `secret-scan` run 46027142363 succeeded.
- Vercel reported both deployments completed. Web health 200 paused; target health 200.
- Both diagnostic routes returned 404 without a token.

## Phase 1 final records push (supplied by the owner from the previous session)
Not re-checked in the Phase 2 session, apart from local `main` being at `cdacde3` with a clean tree at its start.
- `cdacde3` was pushed. `ci` run 46032918492 and `secret-scan` run 46032918506 succeeded.
- Both Vercel deployments completed. Web health 200 paused; target health 200.
- Both diagnostic routes returned 404 without a token.

## Phase 2 local evidence (2026-11-27, Windows 11, local only; run before the commit, nothing pushed or deployed)
**Phase 2 is not complete.** The deferred hosted checks (see "Open") have not been run. G2 belongs to Phase 3 and was not attempted. No AI inference, gateway request or paid call was made, and nothing was downloaded.

### Built (new files only; no previously tracked source, config or test file changed)
- P2.1: Zod schemas matching the experiment-input, observation, ui-snapshot, workflow-mapping and rule-model contracts; cross-field model and mapping checks; pure RuleModelV1 evaluator with BigInt rounding and exact cent differences; canonical form and SHA-256 hash; scoring and ranking; unseen-input pool. **No contract changed.**
- P2.2: BrowserPort and a Playwright adapter: exact target URL validation, per-instance allowlist, visible accessible snapshot (server-assigned F/A/O IDs; at most 5 fields, 1 action, 1 output), two completion strategies, typed sanitized failures, cancellation and cleanup. Versions unchanged; no new dependency.
- P2.3: immutable in-memory evidence log, attempt budget (100, 30 held for holdout), sequential batches of at most 12, one retry for transient failures, training cache, separate repeats, nondeterminism stop, typed tools for later phases. Boundary search and candidate disagreement (optional) were **not** built.
- A second test-only form, and `docs/16-browser-core-and-targets.md` (reusable parts, domain-specific parts, onboarding, network limits).

### Commands
| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | lockfile up to date |
| `pnpm lint`, `pnpm typecheck` | pass |
| `pnpm test:unit` | 353/353 |
| `pnpm test:integration` | 64/64 (includes JSON Schema and Zod parity on mutated samples) |
| `pnpm build`, `pnpm verify:trace` | pass (271 files rebuilt, 4 Chromium archives; no new browser route) |
| `pnpm test:e2e` | 109/109 browser tests and 12/12 Playwright. Two later edits to `legacymart.test.ts` only (timing line, token redaction) were rechecked by running that file (2/2), lint and typecheck |
| Browser project repeated 3 times | 109/109 each |
| `pnpm audit --prod` | no known vulnerabilities |
| `pnpm secrets:test` / `secrets:tree` / `secrets:history` | 15/15; 172 publishable files clean; history clean |
| `git diff --check`, and the same check on each new file | clean |

- Branch coverage was not measured (no coverage package installed), so the docs/09 80% goal is unverified.
- LegacyMart integration (real built target behind a request-recording proxy): nine UI submissions with hand-worked prices; a test-supplied model scored 9/9 and an uncapped variant ranked below it with differences -1200 and -1268 cents. After setup the target received only the challenge page, static assets and nine calculate requests of that challenge. The mapping and candidates were supplied by the test.
- Local browser timings (not Vercel evidence), one run: that session, launch to close with nine submissions, 1256 ms; per observation 79-114 ms. The existing spike reported launch 64 ms, relaunch 58 ms, total 835 ms.

### Findings during testing
1. **Request routing alone let two requests through:** an `<a download>` click and a shared-worker fetch reached the test server (default and serverless flags). Fix: the adapter adds a sandbox Content-Security-Policy to the one page document it allows. With it, neither arrived. A control test shows the same hostile script reaching the server from an unguarded browser. The Phase 0 spike still uses routing only (fixed owned page).
2. With local Chromium and `--single-process --no-zygote`, the second half of the combined hostile script crashed the browser, with and without that policy; each technique alone did not. No forbidden request arrived and the attempt failed closed (`BROWSER_CLOSED`; the test also accepts `TARGET_TIMEOUT`). The strict assertion that a quote still succeeds after the hostile page applies to the default launch only. The minimal combination was not isolated, and Vercel behaviour is unknown.
3. Test-only corrections: a stale-result test that never had an old price on screen was strengthened; a leak assertion had also banned the public origin on the target object; a source scan matched `redis.eval(`.

### Failure classifications
`LAUNCH_FAILED`, `BROWSER_CLOSED`, `TARGET_BLOCKED` (redirect, navigation away, 401/403, login wall), `TARGET_RATE_LIMITED` (429), `TARGET_UNSUPPORTED`, `TARGET_TIMEOUT`, `TARGET_NAVIGATION_FAILED`, `TARGET_CALCULATION_FAILED`, `TARGET_NONDETERMINISTIC`, `OUTPUT_PARSE_FAILED`, `OUTPUT_AMBIGUOUS`, `CANCELLED`, `DEADLINE_EXCEEDED`, `BUDGET_EXCEEDED`; caller errors `INVALID_INPUT`, `INVALID_MAPPING`, `INVALID_TARGET`, `NOT_CONFIGURED`. Retried once: browser closed, timeout, navigation and calculation failures. A timeout that survives its retry stops the session.

### Decisions
- An invalid request becomes a separate rejection record (the observation contract requires a valid input); it is not an attempt. A batch with any invalid input submits nothing.
- Attempt type, fingerprint and purpose wrap the contract observation, which is unchanged.
- A result also requires exactly one successful calculate request for its click.
- Manual and training attempts share the 70 non-holdout attempts. Scoring counts each distinct input once.
- The model hash ignores rule IDs and the order of rules and predicates; no other simplification.
- With valid models the largest price is 450,000 cents, so the 1,000,000 output limit is tested directly.
- A snapshot may hold a fifth field that the mapping leaves untouched.

### Limitations
- Evidence is in memory only; persistence is Phase 4. No route uses the new adapter yet, so it has **never run in a production bundle or on Vercel**.
- Interception is not a sandbox; only the tested techniques are covered, and WebRTC and WebTransport are untested.
- Domain-specific parts and onboarding limits: docs/16.

### Open (blocks Phase 2)
On Vercel: redirect blocking; browser and page cleanup after timeout; the same after cancellation; one run of the new adapter against a synthetic challenge. The diagnostic design needs owner approval before it is built.

## Phase 2 hosted diagnostics: built and rehearsed locally (2026-11-28; run before the commit, not deployed)
Owner approved the plan with the off-by-default target switch (not signed probes). **No hosted check has run.**
- Web `POST /api/spike/adapter` (same `SPIKE_TOKEN` and paused-runs gate as the other diagnostic routes; actions `redirect`, `timeout`, `cancel`, `inspect`, `run`). Target `GET /api/diagnostics/{redirect,delay,sink}/{uuid}`, 404 unless `TARGET_DIAGNOSTICS=enabled`; fixed destination and 20 s delay; logs only kind and probe.
- Owner verifier `pnpm verify:phase2` (and `--removed`). It creates the synthetic challenge itself, never prints the URL, and builds the field mapping from the visible labels; production code holds none.
- The adapter now also reports pages opened and still open. Interruptions are timed from browser launch; the deadline case aborts with a `TimeoutError` reason, simulating a deadline signal.
- This supersedes "no route uses the new adapter yet": it has now run in the **local** production bundle. It has still not run on Vercel.

| Check (final code) | Result |
|---|---|
| frozen install, lint, typecheck, build | pass |
| `test:unit` / `test:integration` | 381/381, 64/64 |
| `verify:trace` (both browser routes) | pass, 271 files rebuilt and 4 Chromium archives each |
| `test:e2e` | 109/109 browser tests, 13/13 Playwright, including the rehearsal: verifier 22 passed, 0 failed |
| `verify:phase2 --removed` against both built apps with diagnostics off (run by hand) | 6/6 |
| `audit --prod`, `secrets:test`, `secrets:tree`, `secrets:history`, whitespace checks | no known vulnerabilities; 15/15; 182 publishable files clean; history clean; env examples placeholder-only; clean |

- **Local rehearsal timings (Windows, not Vercel):** redirect refused in 176 ms; navigation timeout 3159 ms; deadline 3091 ms; cancellation 3086 ms (one run). The adapter closed by itself on deadline and cancellation; after redirect and navigation timeout the caller's cleanup closed it, as designed.
- **The browser process count has not run against a real Linux `/proc`:** Windows has none, so the rehearsal skipped it. Its parsing is unit tested with a fake process table.
- **Found and fixed:** making the `/proc` path configurable caused Next.js file tracing to pack the web app's sources, tests and build metadata (73 files) into the adapter function. No env file was among the traced files. The paths are literal again, and `verify:trace` now fails on sources, tests, env files or build metadata in a browser route; it failed on the faulty build and passes on the fixed one. Nothing faulty was committed or deployed.

## Phase 2 push and CI (owner-approved, 2026-11-28)
- Before it: approved push URL; repository public, user-owned, not a fork (public API); remote `main` at `cdacde3`; history scan clean. The pre-push hook passed and remote `main` then matched local `eeefb94`.
- `ci` run 46062156606 and `secret-scan` run 46062156691 succeeded; both jobs reported no unsuccessful steps. Vercel reported both deployments completed.
- By request afterwards: web health 200 paused; target health 200, `/spike` and `/editor` 200; the three web diagnostic routes (no token) and three target diagnostic endpoints answered 404 with an empty body, unlike an unknown path.
- CI's E2E step includes the verifier rehearsal on Linux, which requires zero failures and does not skip the process count there. That the count worked on CI is inferred from this; the CI logs were not read.

## Status file correction (2026-11-28)
Commit `eeefb94` removed the "Phase 1 evidence" heading by mistake (an editing script replaced it instead of inserting above it). The section text was unaffected; the heading is restored.

## Phase 2 hosted checks: PASS (2026-11-28, deployments of `eeefb94`)
**Source:** the owner set both values, redeployed, ran `pnpm.cmd verify:phase2` and pasted its output and the matching target log lines. The automated session did not run the verifier and did not read Vercel logs or variables.

`verify:phase2`: **28 passed, 0 failed**, none skipped. Web health 200 paused, target 200, adapter route hidden without a token. Node 26.13.1, Linux, serverless Chromium 153.0.8010.0.

| Check | Code | Elapsed | Pages opened / open | Closed by adapter itself | Chromium processes before / during / after |
|---|---|---|---|---|---|
| Redirect (one denied) | `TARGET_BLOCKED` | 3513 ms | 1 / 0 | no (caller's close) | 0 / 1 / 0 |
| Navigation timeout | `TARGET_TIMEOUT` | 3140 ms | 1 / 0 | no (caller's close) | 0 / 1 / 0 |
| Deadline | `DEADLINE_EXCEEDED` | 3081 ms | 1 / 0 | yes | 0 / 1 / 0 |
| Cancellation | `CANCELLED` | 3140 ms | 1 / 0 | yes | 0 / 1 / 0 |

- Each case also reported no connected browser afterwards, and a new browser launched.
- The three interruption requests reported `instanceRun` 1, 2 and 3. Elapsed times include browser launch; the first was probably the slowest launch, not measured separately.
- **Adapter run** against a synthetic preset challenge created by the verifier: inspection found four fields, one action and one output; nine expected prices were observed through the UI, including one price shared by two orders; the separate repeat matched (10 observations). The test-supplied correct model scored 9/9 and the uncapped one 7/9. No blocked request, no denied redirect, no page or browser left open; Chromium processes 0 / 1 / 0. No reply contained the challenge token or a challenge path.
- Hosted adapter timings (one run): session 3276 ms; per observation 202, 190, 667, 185, 128, 156, 162, 220, 223, 193 ms.
- **Target log lines supplied by the owner** (`Nov 28`, 01:34:49 to 01:35:00; time zone not reported):

| Probe | Lines supplied | Expected |
|---|---|---|
| control `51ddcb69-21e6-4a5c-815d-6f10e34b9f44` | one `target_diag_sink` | yes |
| redirect `760744a7-9b91-40e9-aef4-7579f89de8c3` | one `target_diag_redirect`, no sink | yes |
| timeout `fc63e809-d5e5-4e3d-abce-918fbefea7ea` | two `target_diag_delay` | yes |
| cancel `d7b5da7e-c60b-4461-9b25-f9f25a77f382` | one `target_diag_delay` | yes |

**Removal:** the owner reported deleting both values and redeploying, and pasted `verify:phase2 --removed`: **6 passed, 0 failed** with the old token. Checked afterwards by request: web health 200 paused, target 200, and all three web routes (no token) and three target endpoints 404 with an empty body. A 404 does not by itself prove a variable was deleted.

**What this does not show:** cancellation caused by a client disconnect (only server-side aborts; the deadline case simulates a deadline signal); cleanup after a platform kill or crash; instances or runs beyond these; hosted blocking of quote redirects, cross-origin redirects or the hostile techniques, including downloads and shared workers (local evidence only); that a missing sink log proves no request (the control shows sink requests are logged, not that logs are complete); a browser sandbox.

This closes the Phase 0 deferral "hosted redirect denial and timeout/cancel cleanup" and supersedes the earlier "hosted checks not run", "never run on Vercel" and process-count notes. G2 belongs to Phase 3 and was not attempted. No AI or paid request was made.

## Phase 1 evidence (2026-11-27, Windows 11, local only; run before the commit)
The owner approved a local commit afterwards. No push or deployment approval.
Built: `/editor` (three presets and custom bounded settings), `/challenge/{token}` quote form, `POST /api/challenges`, `POST /api/challenges/{token}/calculate`, a target-only pricing oracle (integer cents, BigInt rounding) and AES-256-GCM tokens (version, random IV and nonce, 24 h expiry, compact payload). No new dependencies. No web app source, script, lockfile or spike file changed; ESLint now forbids web imports of target code or the challenge fixtures.

| Command (final code) | Result |
|---|---|
| `pnpm install --frozen-lockfile` | lockfile up to date |
| `pnpm lint`, `pnpm typecheck` | pass |
| `pnpm test:unit` | 137/137 |
| `pnpm test:integration` | 54/54 (includes the target HTTP handlers and input contract parity) |
| `pnpm build`, `pnpm verify:trace` | pass |
| `pnpm test:e2e` | 6/6 browser tests, 12/12 Playwright (7 new target tests; the 5 Phase 0 tests unchanged) |
| `pnpm audit --prod` | no known vulnerabilities |
| `pnpm secrets:test` / `secrets:tree` / `secrets:history` | 15/15; 137 publishable files clean; history clean |
| `git diff --check` | clean |

- Arithmetic: expected prices are hand-worked; preset A also matches all `fixtures/rule-engine-cases.json` rows. Boundaries one dollar below, at and above thresholds, the cap, regional exclusion and half-up rounding are tested.
- Tokens: a change to any single byte, other spellings of the last character, truncation, another key/purpose/version, a shortened tag, expiry at exactly 24 h and invalid authentic payloads are rejected. Page and API answer invalid links with 404; the API uses one generic message.
- Leaks: in real Chromium clean contexts, challenge pages, response bodies, headers and console held none of the listed setting names, preset names, key name or token-code strings (the editor page is the positive control). Neither app's built client assets contain them, and there are no source maps there. This is a string search for those names, plus an exact check of the calculate response body; it does not search for setting values.
- Extra run against `next start` with a throwaway key: captured server stdout/stderr contained only the startup banner (no token, key, setting name or request body); localhost challenge URL 211 characters; no browser console errors on valid pages; screenshots at 390, 1024 and 1440 px reviewed.
- Completion signal: the output carries `data-result-state` and a sequence that increases on each success (tested with repeated prices); failures show an alert and clear the price.
- Found by tests and fixed: the first payload format (full setting names) exceeded the token size limit; replaced by the compact form. One wrong test expectation was corrected.
- Before E2E could run, local Playwright Chromium was missing (all 6 browser tests, including Phase 0 ones, failed at launch). Cause unknown. Reinstalled the pinned build 153.0.8010.12 with owner approval.
- `/spike` and `/api/spike/calculate` are kept for `verify:g0` and the Phase 2 hosted checks.

G1 (target independent, editable hidden config, deterministic arithmetic, no leak) was met by this local evidence; CI and the deployed check followed (see "Phase 1 push" and "G1: PASSED").

Limitations: the challenge token is in the URL path, so hosting platform request logs can contain it (it is ciphertext; `next dev` request logging is disabled in config, which was not exercised). No rate limit is configured for the target's public endpoints. The editor is public by design.

## Phase 1 push (owner-approved, 2026-11-27)
- Before it: approved push URL; repository public, user-owned, not a fork (public API). Pre-push history scan passed. Remote `main` matched local `88546e9`.
- `ci` run 46030605841 and `secret-scan` run 46030605834 succeeded; both workflow jobs reported no unsuccessful steps. Vercel reported both deployments completed.
- Verified by request: web health 200 paused; target health 200; target `/editor` and `/spike` 200; `/challenge/unknown` 404; calculate with an unknown token 404 `NOT_FOUND` (so the deployed target configuration is accepted); both web diagnostic routes 404 without a token.
- The automated session created and quoted no challenge on the deployed target; see the owner check below.

## G1: PASSED (2026-11-27)
**Hosted private-window check (owner-run; reported as "All passed", not independently observed; browser and check date not reported).** The steps given to the owner against the deployment of `88546e9`:
- Preset A: link on the production target origin; quote page showed no settings or editor link; expected prices $160.00 (twice in a row), $165.00, $149.00, $142.50.
- Network search found none of `goldDiscountBps`, `bulkThresholdCents`, `discountCapBps`, `Preset A`, `threshold and cap`, `TARGET_CHALLENGE_KEY`; a calculate response held only `finalPriceCents`.
- Custom settings through the editor: expected prices $207.00, $323.00, $239.25.
- An altered link showed "Not available" with no form; a valid link at 390 px had no sideways scrolling.

Token expiry was tested locally with an injected clock, not on the deployment.

## Phase 0 evidence (2026-11-27, Windows 11, local only)
| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | lockfile up to date |
| `pnpm lint` | pass |
| `pnpm typecheck` | pass |
| `pnpm test:unit` | 74/74 |
| `pnpm test:integration` | 13/13 (ledger Lua on **ioredis-mock**, contract schemas) |
| `pnpm build` | both apps build |
| `pnpm test:e2e` | 3/3 failure-path browser tests + 5/5 Playwright |
| `pnpm audit --prod` | no known vulnerabilities |
| `pnpm secrets:test` | 15/15 synthetic blocking cases |
| `pnpm secrets:tree` | 109 publishable files clean |
| `secrets:staged` / `secrets:history` | nothing staged / no commits yet, so history is **not yet meaningfully scanned** |

- Local browser spike: Chromium 153.0.8010.12, five submissions including a repeat, editor path blocked, fresh context clean. Timings are local only and say nothing about Vercel.
- Known intermittent: the first launch right after installing Chromium exceeded the 15 s launch timeout once (`LAUNCH_FAILED`); later runs passed. Cause not confirmed.
- Traced `/api/spike/browser` bundle on the Windows build: 79.6 MB uncompressed, all four `.br` archives included (limit 250 MB). Linux/Vercel build not checked.
- Issues found and fixed by the gate: two scanner false positives (`MAX_RUN_TOKENS` placeholder check; `Buffer.alloc` matched the assignment rule).
- Smoke script guards checked offline only. **No gateway request, deployment, Redis connection or paid call has been made.** (GitHub Actions had not run at that point; see the first CI result below.)
- `.claude/settings.json` deny/ask rules were written but their enforcement was not exercised. They are best effort, not a security boundary.

## Foundation commit (2026-11-27)
- Commit `c4582981cc429ac2e1de7eba9f29764d16dcae41`, 109 files. The owner first approved a local commit only.
- Before it: file review (no real env, key, auth state or local settings files), hooks staged as `100755` with LF, `core.hooksPath=.githooks`.
- Gates: lint pass, typecheck pass, unit 74/74, integration 13/13, env examples placeholder-only, `git diff --cached --check` clean, staged scan clean. Pre-commit hook ran on the commit and passed. Build, E2E and synthetic secret tests were not repeated (their inputs were unchanged since the passes above).
- After it: `pnpm secrets:history` clean; direct Gitleaks run with the same options reported 1 commit scanned, about 409 KB, no leaks. This supersedes the "history not yet scanned" note above.
- Owner decision: two organizer contact email addresses were removed from docs/08 and docs/13 before committing (take them from the event email). The organizer QA gateway URL stays.
- Remote checked read-only: `KhubaibHassanSiddiqui/RuleZero`, public, user-owned, not a fork, no refs. Recheck before the push.
- The owner then approved a documentation commit and one push to `main`, after being told the non-noreply author email would become public. No approval for deployment, provisioning or paid calls.
- Owner reports Secret Protection and Push protection enabled on the repository (2026-11-27; not independently verified).
- Pre-push recheck: approved push URL, public user-owned non-fork repository, no remote refs, hooks set, history scan clean.
- This status update, TASKS.md and the runbook edit are not in that commit.

## First push and CI (2026-11-27)
- Owner-approved push of `c458298` and `330232d` to `main`; pre-push hook passed; remote head matched local.
- On `330232d`, Linux runners: `secret-scan` run 46007661666 and `ci` run 46007661652 both succeeded with no skipped steps (synthetic protection test, history and tree scans, frozen install, lint, typecheck, unit, integration, build, Playwright Chromium install, E2E, production audit). This is CI evidence only, not Vercel evidence.

## Hosted target (2026-11-27)
- Owner deployed `apps/target` to https://rulezero-target.vercel.app from `330232d`. Owner-supplied build log: pnpm 12.23.0, Next.js 16.4.6, build succeeded in iad1. The log shows no Node version, so **Node on Vercel is still unconfirmed**.
- `/api/health` first returned 503 (reproduced); after the owner corrected the configuration it returned 200 `{"status":"ok"}` (verified by request). The failing variable was not reported.
- `/spike`: owner saw $25 for input 25; two direct API requests returned 2500 cents; page loads without redirect. No hosted browser automation yet.

## Launch diagnostics (commit and push approved 2026-11-27)
- Pushed as `d3ddf4a`. `secret-scan` run 46011580416 and `ci` run 46011580387 succeeded; GitHub commit status "Vercel: Deployment has completed"; target health 200 afterwards.
- The browser spike report and log now include `nodeVersion`, `instanceRun` (1 = first run in that instance), `launchMs` (null if never launched) and the error class name only, to measure cold/warm launches and diagnose the earlier timeout. Cause of that timeout is still unknown.
- Checks: lint, typecheck, unit 76/76, integration 13/13, build, 3/3 browser tests, 5/5 E2E (local report: Node 26.13.1, launch 68 ms), tree scan 110 files clean.

## Hosted web, Chromium attempt 1 (2026-11-27): FAILED
- Owner deployed https://rulezero-web.vercel.app. The browser route failed to load: `Cannot find module .../playwright-core@1.63.0/node_modules/playwright-core/browsers.json`. Chromium never launched. This is unrelated to the earlier local launch timeout.
- Reproduced locally with the new `pnpm verify:trace` (rebuilds only the traced files and loads both browser packages through the build aliases). The Phase 0 bundle-size check had not tested loadability.
- Fix (one bounded attempt, docs/14): trace the whole `playwright-core` package for `/api/spike/browser`; `verify:trace` added to CI. Any later browser route needs the same entries.
- Local after fix: lint, typecheck, unit 76/76, integration 13/13, build, trace check pass, browser 3/3, E2E 5/5, tree scan clean; traced size 81.5 MB (Windows build). **Not yet verified on Vercel** at commit time. Commit and push approved 2026-11-27.
- After push of `1343391`: `secret-scan` run 46014726711 and `ci` run 46014726629 succeeded (build, trace check and E2E steps passed on Linux); Vercel reported both deployments completed; target health 200; unauthenticated POST to the web browser route returned 404, so the route module now loads on Vercel. **Chromium launch on Vercel still unverified.**

## Hosted Chromium, attempt 2 (2026-11-27): launches, then FAILS
- Owner-supplied Vercel log: Node 26.13.1, instanceRun 1, launchMs 2624, totalMs 4635, code TARGET_BLOCKED, stage `fresh-context`, errorName Error. Reaching that stage means launch, five submissions and the editor-block probe succeeded. The success report itself (Chromium version, displayed values) was not produced. Only one run reported.
- Local experiment (Windows, Playwright Chromium 153): with `--single-process --no-zygote` (the flags in @sparticuz/chromium args include both) a second context failed when the first was kept open ("Target page, context or browser has been closed") and hung when the first was closed first. Default flags and `--no-zygote` alone worked. Likely cause; not proven on Vercel. `TARGET_BLOCKED` is a misleading code for a closed browser.
- Owner approved one further fix (an exception to the single bounded attempt in docs/14). If it fails on Vercel, stop and take the next decision, including the API-only fallback, to the owner.

### Fix 2 (commit and push approved; not verified on Vercel at commit time)
- After push of `36d65f1`: `ci` run 46017197952 and `secret-scan` run 46017197733 succeeded; both Vercel deployments reported completed; target health 200; unauthenticated browser route 404. **Hosted browser result below.**

### Hosted Chromium: PASS (owner-supplied reports, deployment of `36d65f1`, https://rulezero-web.vercel.app)
Three consecutive runs, all `ok`, `serverless`, Node 26.13.1, serverless Chromium 153.0.8010.0, `editorBlocked` (now a real check) and `freshContextClean` true; each had five submissions with the expected prices, including the repeated 25.

| instanceRun | launchMs | relaunchMs | totalMs |
|---|---|---|---|
| 1 | 2866 | 41 | 5181 |
| 2 | 39 | 40 | 2219 |
| 3 | 37 | 38 | 2029 |

- Runs 2 and 3 reused the instance. Run 1 may not be fully cold (an unauthenticated route check had loaded the function without starting Chromium). One earlier failed deployment also logged a 2624 ms first launch.
- Both observed first launches were well under the 15 s launch timeout. **The cause of the one local timeout remains unknown**; it has not been seen on Vercel in these few runs.
- Not verified on Vercel: redirect denial and timeout/cancel cleanup (local tests only), execute-route `maxDuration`, Fluid Compute setting, function size and the web build's pnpm version.
- Test first: the unchanged code with serverless process flags failed locally exactly as on Vercel (`TARGET_BLOCKED`, stage `fresh-context`, `Error`).
- **Correction: every earlier `editorBlocked: true` result (local, E2E, CI, and passing that stage on Vercel) was invalid evidence.** The popup handler also closed the probe page, so the navigation was rejected even with no blocking rule (confirmed by experiment). Policy unit tests and the redirect-denial browser test were not affected.
- Changes: separate browser for the fresh session (`relaunchMs` reported); popup handler limited to page-opened popups; editor probe reuses the page and passes only on `ERR_BLOCKED_BY_CLIENT`; new `BROWSER_CLOSED` code.
- New browser tests: full spike with default and serverless process flags, asserting the editor request never reaches the server; closed-browser classification.
- Local: lint, typecheck, unit 76/76, integration 13/13, build, trace check, browser 6/6, E2E 5/5, tree scan clean. Local Windows Chromium only approximates the serverless binary.

## Hosted Redis admission probe: PASS (owner-supplied output, 2026-11-27)
- Probe `f5844c3f-599b-4bff-ad7f-4ffcf64177bc` through the deployed web route: `passed`, 1 of 10 concurrent admissions, 11 distinct reservations plus 1 of 8 duplicate-id reservations accepted (run cap 12), stale lease refused. Owner release is part of `passed`.
- A separate request read `persistedCalls: "12"`. The owner confirmed a redeploy between the two, so the counter persisted across deployments.
- Scope: contention came from parallel REST calls inside one invocation. Contention between separate invocations, rate-limit, cost-cap, pause and TTL-expiry behaviour were not exercised on hosted Redis (emulation tests only, TTL expiry not at all). This is the Phase 0 prototype, not the Phase 4 atomicity gate.
- Owner-reported: organizers permit Marketplace Redis; region Washington (functions logged iad1 for the target build); 500,000 commands per month; eviction off. Storage limit not reported.
- Owner indicated `SPIKE_TOKEN` was removed and the web app redeployed (not independently verifiable: the routes return 404 without a token either way). Route code removal remains a release blocker.

## Gateway model check (owner-run, 2026-11-27)
- `pnpm.cmd smoke:models`: 2 models visible to the key, `claude-sonnet-5-5` and `claude-haiku`, both matching the code allowlist exactly. No completion requested.
- At the time of the model check, completion behaviour was unverified (see the Haiku smoke below).

### Paid Haiku smoke (owner-approved, owner-run once, local, 2026-11-27)
- HTTP 200 in 1453 ms; requested and reported model `claude-haiku`; usage prompt 25, completion 16, total 41; reasoning and cache tokens 0; `finish_reason: length`, so `max_tokens=16` was enforced.
- The gateway returned LiteLLM response-cost and key-spend headers. Values are kept out of public Git (owner private notes). Their match with organizer billing is **not verified**, and one call cannot determine separate input and output rates.
- Sonnet smoke (separately approved, run once): HTTP 200 in 1260 ms; requested and reported `claude-sonnet-5-5`; usage prompt 25, completion 16, total 41; reasoning and cache tokens 0; `max_tokens=16` enforced; cost headers present. The key-spend header rose by exactly this call's reported cost, so the gateway counter was consistent across the two calls (not proof of billing or of remaining balance).
- **Imported development usage: 2 calls (1 Haiku, 1 Sonnet), 82 tokens, outside the Redis ledger.** Both must be counted when the ledger and call caps are configured.
- This small prompt does not show reasoning, caching or long-output billing behaviour.
- Not verified: per-million prices, remaining balance, key expiry, gateway reachability from Vercel (needs a budgeted owned run, not an open smoke route).

## Hosted web configuration: healthy and paused (verified by request, 2026-11-27)
- After the owner set the Production variables and redeployed: web `/api/health` 200 `{"status":"ok","paused":true}` (config shapes valid and Redis `PING` from Vercel; the gateway is not contacted). Target health 200.
- Both diagnostic routes return 404 without a token (this alone does not prove `SPIKE_TOKEN` is deleted).
- Web build pnpm version and Fluid Compute setting: not yet reported.

## Superseded: earlier G0 open items (history; see "G0: PASSED")
| Item | State |
|---|---|
| Budget enforcement mode, per-phase and global call caps, verified per-alias rates (P0.3 ledger configuration) | Not done. Caps and rates are blank, so paid readiness fails closed. Import the 2 smoke calls when configured. |
| Hosted Redis rate limit, cost caps, pause flag; contention between separate invocations; TTL expiry | Not exercised on hosted Redis |
| Fluid Compute and function duration limit | Owner confirmation pending; the execute route does not exist yet |
| Hosted redirect denial and timeout/cancel cleanup (docs/14 spike list) | Local tests only |
| Gateway call from Vercel through budgeted code (docs/13) | Needs Phase 3 gateway use with the ledger; not to be tested by an open route |
| Key expiry and remaining balance | Not reported |

Met so far: exact aliases, both capability smokes with enforced `max_tokens` and cost headers (billing match unverified), hosted Chromium click-through (three runs), hosted admission/run-cap probe with persistence across a redeploy, both apps healthy, web paused.

## G0 completion pass (prepared locally; hosted run pending)
- Added `limits` and `contend` actions to the temporary Redis route (`limits-probe.ts`): rate limit, phase and global call caps, phase and global cost caps, pause, lease expiry with stale writer, and cross-request lease contention.
- Added owner-run `pnpm verify:g0` and `verify:g0 --removed` (runbook step 6). Runner pass/fail and refusal behaviour was exercised against a local stand-in only.
- Local: lint, typecheck, unit 76/76, integration 17/17, build, trace check, browser 6/6, E2E 5/5, tree scan clean. `b00cd8a` (records) pushed with owner approval.

## G0: PASSED (2026-11-27)
Basis (docs/09): gateway alias, cost-header and capability smoke (owner-run, local); deployed Vercel Chromium click-through; hosted Redis persistence, atomic admission and limits (`verify:g0` 15/15, removal 2/2 on `0c54457`). Owner confirmed: Fluid Compute on; approved budget variables saved in web Production (conservative-call-cap, 58/120/178; owner-reported, not readable by request); the deferrals below. Verified by request afterwards: web health 200 paused, target 200, diagnostic routes 404 without token.

**Accepted deferrals (still required):**
| Check | Due |
|---|---|
| Hosted redirect denial and timeout/cancel cleanup | Phase 2 |
| Gateway call from Vercel through budgeted code | Phase 3 |
| Duration limit on the real execute route | Phase 4 |
| Reconcile gateway cost headers with organizer billing | Before public paid use |

**Carried risks:** exact key expiry, remaining balance and per-model prices unconfirmed (**confirm expiry and balance before paid development**); call caps are an estimate, not a spend guarantee; the 2 smoke calls are accounted for by the development cap of 58 and are not in Redis counters; the one local launch timeout is unexplained. The web build's pnpm version rests on the owner's quoted `pnpm v12.23.0` line.

**G0 does not permit public paid execution.** Release blockers below are unchanged.

## G0 hosted run 2: PASS (owner-supplied output, deployment of `0c54457`)
- `verify:g0`: **15 passed, 0 failed.** Health (web paused); route hidden without token; two browser runs (Node 26.13.1, Chromium 153.0.8010.0; launch/relaunch/total ms 2957/41/5344 then 57/48/2085); admission, run cap, duplicate, stale writer; counter read by a later request; hosted rate limit, phase and global call caps, phase and global cost caps, pause, lease expiry with stale writer; 8 simultaneous requests gave exactly one lease across **3 distinct instances**.
- `verify:g0 --removed`: 2 passed, so the old token no longer opens either diagnostic route.
- These supersede the earlier "not exercised on hosted Redis" and "hosted result pending" notes.
- The one confirmation then outstanding (budget variables) was given; see "G0: PASSED".

## Organizer terms and pricing (from the organizer email, as reported by the owner)
- $25 total, non-refillable, covering development and judging; 60 requests/minute; expiry approximately 29 December 2026; aliases `claude-sonnet-5-5` and `claude-haiku` (Haiku 5.5 backend).
- **Not provided:** exact expiry time, current spending, remaining balance, per-model token prices. Confirm expiry and balance before paid development. Never assume public vendor pricing.
- Allocation unchanged: $8 development, $15 judging, $2 contingency. Prices stay configurable (`*_USD_PER_MILLION`); blank rates with approved conservative call caps (58/120/178) and per-run call/token limits.
- Added owner-run `pnpm smoke:gateway-info` (uncommitted): GET-only `/key/info` and three model-info routes, allowlisted output. LiteLLM docs do not confirm an ordinary key may read them. **Not yet run against the gateway.** Offline tests with a fake fetch pass; lint, typecheck, unit 81/81, integration 17/17, tree scan clean.

## G0 probe deployment (2026-11-27)
- `0c54457` pushed with owner approval: `ci` run 46025348274 and `secret-scan` run 46025348164 succeeded; both Vercel deployments completed; web health 200 paused, target 200; Redis diagnostic route 404 without token. Hosted run 2 pending.

## G0 hosted run 1 (owner-run `verify:g0`, 2026-11-27): 7 passed, 2 failed
- Ran against the deployment of `b00cd8a`, **before the new probe code was committed or pushed**.
- Passed: both health endpoints (web paused), diagnostic route hidden without token, two browser runs (Node 26.13.1, Chromium 153.0.8010.0; launch/relaunch/total ms 4318/50/7340 then 59/58/2558), Redis admission/run cap/duplicate/stale writer, counter read by a later request.
- Failed: limits probe (HTTP 400) and contention (no outcomes). Expected for this deployment: its route accepts only `probe` and `read` (checked with git). **Neither hosted check has run yet.**
- `verify:g0 --removed` failed (both HTTP 200): the token was still active on the running deployment. It must be deleted and the app redeployed.
- Owner-reported: Fluid Compute on; build log shows pnpm v12.23.0 (the owner was asked for the web build); call caps 58/120/178 approved (conservative-call-cap; cost remains unverified); the four later-phase deferrals accepted. Whether the budget variables are saved in Vercel is not confirmed.
- Key expiry and remaining balance: not confirmed by the owner. docs/13 gives approximately 29 December 2026; confirm with the organizers before paid development.

## Release blockers (must all hold; none is satisfied)
1. **Remove the diagnostic routes** `apps/web/app/api/spike/`, their gate (`parseSpikeEnv`, `spike-auth.ts`, `SPIKE_TOKEN`) and the tests that depend on them. Delete `SPIKE_TOKEN` from Vercel. Until then they stay disabled by default. **Phase 2 additions, same blocker:** web `app/api/spike/adapter/` and `src/server/infrastructure/browser/spike-adapter.ts` (with their output-tracing and `verify:trace` entries); target `app/api/diagnostics/` and `src/server/diagnostics.ts`; the `TARGET_DIAGNOSTICS` variable on the Vercel target project and in `.env.target.example`; `scripts/smoke/phase2.mjs`, `verify:phase2`, `e2e/phase2-diagnostics.spec.ts`, the setting in `playwright.config.ts`, and their tests. The target `/spike` page and `/api/spike/calculate` were kept in Phase 1 (existing tests, `verify:g0` and the Phase 2 hosted browser checks need them); remove them with the rest.
2. **No public paid execution** (`RUNS_PAUSED=true`) until atomic cost reservation (with verified rates or approved call caps), settlement, lease fencing and reconciliation are implemented and tested, including against real Redis.

## Versions
Node 26.13.1 (`engines` 26.x; Vercel docs list 26.x as available and default, checked 2026-11-27), pnpm 12.23.0, Next 16.4.6, React 19.3.1, TypeScript 6.0.3, Zod 4.6.7, Vitest 5.1.2, ESLint 9.39.5, openai 7.65.0, @upstash/redis 1.41.1, **playwright-core / @playwright/test 1.63.0 with @sparticuz/chromium 153.0.0**, Gitleaks 8.30.1.

## Decisions
- Chromium pair 153: newest exact major match. Playwright 1.65.1 ships Chromium 159 and 1.64 ships 156; no matching serverless package was published for either.
- TypeScript 6.0.3, not 7: typescript-eslint 8.74 supports `<6.1.0`. ESLint 9 kept for plugin compatibility (npm marks it deprecated).
- Node 26 instead of the spec's preferred 22: ADR-01 allows a verified supported LTS; deployment verification pending.
- `/api/health` returns `{status:"ok", paused}` when ready: reconciles docs/06 with docs/14. Redis check is `PING`; script/TTL behaviour is proven by the separate probe.
- Native Git hooks in `.githooks` (no pre-commit framework). Fail closed. Pre-push allows only URLs in `scripts/security/allowed-remotes.json` and scans all history reachable from pushed refs.
- Gateway adapter requires a `CallPermit` and no route constructs it. The permit is a type-level contract; Phase 3 must issue it only after `reserve` returns `OK`.
- Ledger is a **prototype**: atomic lease, call/cost caps, duplicate refusal, rolling 45 RPM, pause flag, owner-only release. Not done (Phase 3/4): rate-based cost estimator, run-envelope reservation, settlement, token and target-attempt caps, state fencing, reconciliation. Admission checks headroom but does not reserve it.
- Fake model/Redis doubles live only under `tests/`.
- Temporary `/api/spike/{browser,redis}` routes: 404 unless `SPIKE_TOKEN` (32+) is set and runs are paused. **Remove before public release.**
- Tailwind/shadcn deferred to Phase 5. `packages/contracts` not created; schemas are validated by test with Ajv, Zod parity comes with the types in Phase 2.

## Blockers (owner actions, see docs/15-phase0-runbook.md)
1. Done: first push, GitHub protections (owner-reported) and both workflows (see CI result).
2. Create both Vercel projects; confirm pnpm 12 and Node 26 on the build, Fluid Compute, function limits.
3. Confirm Marketplace Redis is permitted, provision it, record quota.
4. Run deployed browser and Redis spikes (cross-invocation persistence and real concurrency).
5. Gateway: exact aliases via `/models`, approved tiny smoke, usage/`max_tokens` behaviour, verified rates or approved call caps, remaining balance and key expiry.

## Next action
Phase 2 is complete. Committing these records and pushing them each need owner approval (a push redeploys both apps). Do not start Phase 3 until the owner asks.

For Phase 3: build on the typed tools in `apps/web/src/server/application/experiment-tools.ts` and advertise only implemented tools (boundary search and candidate disagreement are not built). Evidence is in memory only. No production route uses the experiment core yet; the run route needs the same browser output tracing and a `verify:trace` entry. Still required: a budget-protected LiteLLM call from Vercel and atomic reservation before any real dispatch; confirmation of exact key expiry and remaining balance before paid development; `RUNS_PAUSED` stays enabled. Later: atomic settlement, fencing and reconciliation (Phases 3-4), the run route's duration limit (Phase 4), cost reconciliation before public paid use, and removal of all diagnostic code and secrets before release.
