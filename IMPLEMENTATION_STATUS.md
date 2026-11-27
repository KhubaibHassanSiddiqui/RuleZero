# Implementation status — fill during development
Do not mark items done from planned work. No credentials, plaintext judge challenge config, live tokens, customer data or raw model prompts here. Exact gateway spend/balance stays in private owner notes.

| Phase | Status | Commit | Checks/evidence | Blockers |
|---|---|---|---|---|
| 0 | **Local work complete; G0 NOT passed** | none yet (nothing committed or pushed) | Local gate below | Deploy, hosted Redis, gateway smoke, GitHub settings/CI |
| 1 | Not started | — | — | — |
| 2 | Not started | — | — | — |
| 3 | Not started | — | — | — |
| 4 | Not started | — | — | — |
| 5 | Not started | — | — | — |
| 6 | Not started | — | — | — |
| 7 | Not started | — | — | — |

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
- Smoke script guards checked offline only. **No gateway request, deployment, Redis connection or paid call has been made.** GitHub Actions workflows have never run.
- `.claude/settings.json` deny/ask rules were written but their enforcement was not exercised. They are best effort, not a security boundary.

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
1. Approve first commit and push; enable GitHub secret scanning and push protection; confirm both workflows pass.
2. Create both Vercel projects; confirm pnpm 12 and Node 26 on the build, Fluid Compute, function limits.
3. Confirm Marketplace Redis is permitted, provision it, record quota.
4. Run deployed browser and Redis spikes (cross-invocation persistence and real concurrency).
5. Gateway: exact aliases via `/models`, approved tiny smoke, usage/`max_tokens` behaviour, verified rates or approved call caps, remaining balance and key expiry.

## Next action
Complete the blockers and pass G0 (or choose the labelled API-only fallback under docs/14). Phase 1 has no gateway or Redis dependency and can start once the owner accepts that G0 is still open.
