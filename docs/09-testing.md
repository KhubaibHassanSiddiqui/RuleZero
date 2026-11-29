# 09 | Test strategy and release gates

No plan can ensure bug-free software. Aim for reproducible acceptance evidence, zero known critical/high defects and a reliable public path. Test failures are blockers, not cosmetic issues. Use Vitest for domain/integration, Playwright for E2E, fake model/browser ports in isolated tests, actual model/browser for smoke. No real credentials in tests or CI. Do not run expensive live calls on every commit.

## Test matrix
| ID | Layer | Cases / expected outcome |
|---|---|---|
| T01 | DSL validation | invalid fields/operators/types, extra keys, duplicates, invalid cap, oversized rules, invalid amount step rejected; valid fixtures accepted |
| T02 | Arithmetic | zero/100% discount, cap, stacking, fixed surcharge after discount, threshold inclusivity, round-half-up, exact cents, invalid input; property tests nonnegative bounded output |
| T03 | Target oracle | all seeded configs, boundary ±1 dollar, region exclusion, weekend and cap interactions; independent implementation, hidden config absent from public response and HTML |
| T04 | Browser | actual target form discovery, standard labels, duplicate labels, same-value consecutive quote, validation error, stale result, redirect denial, timeout, abort, fresh context, no direct API replay in UI mode |
| T05 | Agent adapter | native or JSON decision valid, unknown tool/extra keys rejected, malformed JSON/invalid evidence ID bounded retry, missing usage unknown, 401/429/timeout, abort, no hidden config/prompt injection obedience |
| T06 | Orchestrator | scripted fake model produces wrong then revised candidate; real fake-port observations flow to next decision; 3-round/12-call budget enforced, dedupe, insufficient evidence, no valid model, partial, cancellation, restart, late response discarded |
| T07 | Verification | no overlap with attempted training, freeze hash before holdout, deterministic seeded tests, fresh context, exact numerator/denominator, null if zero, target errors separated, low-match label, manual excluded |
| T08 | Persistence | Redis atomic scripts on isolated namespace; owner checks, monotonic events, concurrent admission, atomic reserve/consume, duplicate settlement, lease expiry, stale writer, cancel/finalize race, Redis failure, idempotency, one concurrent run |
| T09 | Security | unauthorized target origin, userinfo, query, private IP, foreign run, bad Origin, malicious decision, arbitrary JS, oversize, rate limits, reset cookie global budget, secrets absent in bundle/logs |
| T10 | API contract | every status/body matches JSON schema, malformed input, cursor pagination, duplicate POST, cancel terminal, compare quota, export correct content/hash |
| T11 | UI | loading/empty/error/busy/partial/cancelled/reconnect, no fake score, disabled compare until terminal, copy/export, keyboard focus, mobile overflow, aria labels, contrast |
| T12 | Public E2E | fresh incognito -> custom challenge -> target URL -> real discovery -> real model tools -> result -> fresh manual compare -> export, no login, no hidden answer in agent data |
| T13 | Live validation | run at least three hidden configs (different thresholds/conditions); record actual accuracy, attempts, model usage, latency, mismatch/revision; verify no fixture result presented live |
| T14 | Performance | bounded 100 submissions and 12 calls; deadline/cancel cleanup, polling overhead, memory/Redis caps, one active job; target p90 180s aspirational; measure and disclose failures |
| T15 | Release | both Vercel projects deploy with separate secrets, TLS/health, actual browser launch, budget survives new invocation and redeploy, incognito no-login, no keys in JS/network, rollback tested |

## Cross-language parity (Phase 5B)
`pnpm test:parity` (also a CI step) generates files for 102 synthetic models (22 hand-written, 80 random from a fixed seed), compiles or runs them with each language's own toolchain and compares every price, in exact cents, with the reference evaluator on **all 4,000 valid inputs**: 408,000 comparisons per language. It also: compiles the C# and Java files unchanged and alone; checks invalid inputs and their error types; shows that a deliberate fault in rounding, a threshold, the cap or a condition is detected; and opens the ZIP with Python's `zipfile`. Only the C# namespace line is rewritten, and a Java package line added, so that many models share one build. C#: `net8.0`, C# 12, warnings as errors, no package source. Java: `--release 17 -Xlint:all -Werror`. TypeScript: `--target es2020 --strict`. Python: `-I -W error`, 3.10 or later (3.10 itself is the stated minimum, not necessarily a tested version; see IMPLEMENTATION_STATUS.md for the versions run). A missing toolchain **fails** the run. `RZ_PARITY_ALLOW_MISSING=1` is for local work only: it skips that language and reports it as pending, which is not a pass.

## Recommended commands (implement scripts in phase 0)
```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test:unit
pnpm test:integration
pnpm test:e2e
pnpm build
pnpm audit --prod
git diff --check
```
CI: install pinned Node/pnpm, frozen lockfile, lint, typecheck, unit/integration, Playwright Chromium install for owned fixture E2E, build; artifacts only sanitized test results. Fake gateway must be explicit `TEST` mode, impossible in production unless clearly labeled replay with no live metrics. Additional tests: tampered/expired target tokens, fresh immutable challenge, model alias allowlist, max_tokens propagated, SDK retries off, missing usage and price, global budget phase separation, global 45 RPM limit, function interruption and duplicate execute. Test coverage goal >=80% branches for pure rule engine and state/budget core; do not game coverage. Test significant failure paths even if percentage not reached. Use deterministic seed fixtures; no arbitrary sleeps (wait for assertions). Do not hardcode fake model outputs in live code.

## Live scorecard template
Record commit, URL, challenge ID, date, gateway alias, mode, duration, model calls/tokens/cost (unknown permitted), target attempts, training fit, holdout passed/valid/attempted, errors, counterexamples, revisions, final status, known limitations. Save evidence JSON and sanitized screenshots. Test new hidden parameters not all preset defaults. Compare model predictions on at least one manually selected input after freeze. For benchmark P1: same target config and initial observations, budgets, model alias, independent common holdout generated before both runs but withheld from both; multiple seeds; report accuracy, cost, latency and counterexamples; do not claim statistical significance on tiny samples. A failed multi-agent comparison is a result, not something to hide.

## Release gates
G0: real gateway alias/cost/capability smoke + deployed Vercel Chromium target click + Redis atomic persistence and limits; if unavailable explicitly block UI route or switch labeled fallback.
G1: target independent, editable hidden config, deterministic arithmetic, no leak.
G2: real agent-selected batch + valid model + real adversarial feedback; verify all essential stages and usage.
G3: independent holdout/manual compare, evidence exports, partial states, budgets and cancellation.
G4: responsive UI and security negative tests, all checks pass or explicitly unresolved noncritical issues documented.
G5: public HTTPS incognito E2E, public GitHub code, no login/secrets, repeatability, correct production URL and <=600-character summary, reserved judging balance. No claim of completed release until performed. Rehearse with a fresh challenge and budget; keep a clearly labeled prerecorded replay as supplemental backup, never substitute for live flow.
