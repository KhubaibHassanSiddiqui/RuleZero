# 17 | API reference for the Phase 5 client

All examples are **synthetic**: the IDs, links and numbers are made up. Wire shapes are in `contracts/`
(`run-snapshot`, `run-event`, `run-export`, `experiment-input`, `start-run`); `docs/06-api-data.md` is the
specification.

## Rules for every request
- Same origin only. No CORS headers are sent, so another origin cannot read a reply.
- Every `POST` needs `Origin: <the app origin>` (browsers send it), `Content-Type: application/json` and a body of at most 16 KiB. Send `{}` where there is no input.
- The session cookie is `HttpOnly`, `SameSite=Strict` and, on HTTPS, `Secure` as `__Host-rz_session`. Script cannot read it. Nothing is kept in `localStorage` for authorization.
- Every reply is `Cache-Control: no-store`.
- A missing run, another owner's run, a bad run ID and a missing or invalid session are all the same `404`.

## Errors
```json
{ "error": { "code": "BUSY", "message": "Another execution is in progress. Try again shortly.", "retryable": true, "requestId": "5b1e0f5a-2c7d-4d0a-9d55-0f0a1b2c3d4e" } }
```
| Status | Code | When |
|---|---|---|
| 400 | `INVALID_INPUT` | bad body, header, cursor or challenge link; `mode: "api"` |
| 403 | `ORIGIN_DENIED` | wrong or missing origin; no valid session on create or challenge creation (message says which) |
| 404 | `NOT_FOUND` | see above |
| 409 | `CONFLICT` | idempotency key reused for another request; compare or export before the run allows it |
| 409 | `BUSY` | compare while the one browser lock is held |
| 429 | `BUSY` | execute while another run executes; create while you have a queued or active run |
| 429 | `RATE_LIMIT` | request limit |
| 429 | `BUDGET_EXCEEDED` | a run, target or comparison limit; no numbers are given |
| 502 | a `TARGET_*` or browser code | compare: the target gave no result. `TARGET_UNSUPPORTED` says the challenge may have expired |
| 503 | `NOT_READY` | runs paused, incomplete configuration, or the target unreachable |
| 503 | `STORAGE_UNAVAILABLE` | storage failed; nothing unprotected runs |
| 500 | `INTERNAL` | unexpected |

## Routes
| Route | Body or query | Success |
|---|---|---|
| `POST /api/session` | `{}` | `200 {"ready":true}`, sets or renews the cookie (24 h, same owner while still valid) |
| `GET /api/health` | | `200 {"status":"ok","paused":true}` or `503`. `paused` is true for `RUNS_PAUSED` or the shared storage pause flag. One instance reuses a reading for 5 s |
| `POST /api/challenges` | `{}` | `201 {challengeUrl, expiresAt}`: LegacyMart generates hidden random settings |
| `POST /api/runs` | `{targetUrl, mode:"ui"}` + `Idempotency-Key: <uuid>` | `202 {runId, status:"QUEUED"}` |
| `POST /api/runs/{id}/execute` | `{}` | held open; `200` final snapshot. `202 {status}` if already active; `200` snapshot if already over |
| `GET /api/runs/{id}` | | `200` snapshot |
| `GET /api/runs/{id}/events?after=N` | `N` 0-1000 | `200 {events, nextAfter, hasMore}`, at most 100, by `seq` |
| `POST /api/runs/{id}/cancel` | `{}` | `202 {status}`; safe to repeat |
| `POST /api/runs/{id}/compare` | experiment input | `200 {actualCents, predictedCents, differenceCents, match, observationId}`; `differenceCents` is predicted minus actual |
| `GET /api/runs/{id}/export` | | `200` attachment (`run-export` v1), finished runs only |

```json
POST /api/runs
{ "targetUrl": "https://legacymart.example/challenge/SYNTHETIC-not-a-real-token", "mode": "ui" }
```
```json
{ "amountCents": 23700, "membership": "gold", "region": "international", "weekend": false }
```
```json
{ "actualCents": 21830, "predictedCents": 21830, "differenceCents": 0, "match": true, "observationId": "0c6a2f4e-7b1d-4e52-a7a9-3d2e1f0b9c8a" }
```

### Snapshot
`targetUrl` is always `<target origin>/challenge/[redacted]`: keep the link yourself if the page needs it
before the first create. `usage.costMicrousd` is always `null` with `costSource: "unknown"` (cost is
private; show "not published", never zero). Token totals are `null` when any call's usage is unknown.
`verification` is `null` until a holdout comparison exists; `accuracy: null` means none was valid, not 0%.

## Client flow
1. `POST /api/session`.
2. Get a link: **Instant Discovery** (`POST /api/challenges`), **Custom Blind Challenge** (popup, below), or a pasted link.
3. Generate one idempotency key and keep it until create answers; resend the same key if the reply is lost.
4. `POST /api/runs`, then `POST /api/runs/{id}/execute` once from an explicit user action and keep that request open. A button that creates and executes in one click must say that it starts a run.
5. Every **2 s** while active: `GET /api/runs/{id}` and `GET .../events?after=nextAfter`; fetch again at once while `hasMore`. Stop at a terminal status. The read limit is 90 a minute per session, so do not poll faster or from several tabs.
6. After a refresh: read the snapshot. Only if it is still `QUEUED` may execute be sent again. A refresh does **not** cancel a run. If execute fails in transport, show reconnecting and read the snapshot: **never create or execute a new run automatically**.
7. A run whose invocation died becomes terminal with `errorCode: "INTERRUPTED"` on a read after its lease expires (up to 6 minutes). It is never resumed.

Statuses: `QUEUED → DISCOVERING → COLLECTING → INFERRING ⇄ CHALLENGING → VERIFYING → COMPLETE | PARTIAL | FAILED | CANCELLED`.
`COMPLETE` means every stage ran with at least 20 valid comparisons, not that the model is right.
A run that was cancelled always ends `CANCELLED` if the cancel was accepted before it ended.

### What to show during a run, and where revisions are
| Need | Source |
|---|---|
| stage and round | snapshot, `stage_changed` |
| agent decisions and model aliases | `agent_decision` |
| tool activity | `experiment_result`, linked to a decision by `correlationId` (null for holdout, and for the repeat checks, which are `TRAIN` observations no agent asked for) |
| candidates and scores | `candidate_scored` (a new candidate ID after counterexamples is a revision) |
| counterexamples | `counterexample` |
| usage | snapshot `usage`, `usage_updated` |
| frozen model, verification | `model_frozen`, `verification_progress`, snapshot |
| **revision records**, rankings, seed, sampling, holdout differences | **export only** (finished runs) |

### Limits (documented values; the export states the effective ones)
12 model calls including repairs · 40,000 reported tokens · 100 target attempts, at most 70 outside holdout and 30 holdout · 12 inputs per batch · 3 rounds · 180 s · 1 execution at a time · 5 manual comparisons per run · 1 queued or active run per session.
Requests, per session / everyone: create 100 / 100 per hour; new challenge 5 per 10 min and 30 per hour / 150 per 10 min and per hour; execute 6 / 300, reads 90 / 3,000, cancel 10 / 300, compare 10 / 150 per minute. These limits do not protect money; the ledger does.

**No limit per network address** (owner decision, 2026-11-30): judges may share one network and may run as often as they like. The earlier limits of 10 challenges and 10 creates per hour and 6 admitted runs per day per address are removed, and a session may create as many runs as everyone together. What this gives up: anyone with the address, not only a judge, can start runs one at a time until the call caps or the model key run out. Spending stays bounded only by the ledger's call and token caps, one execution at a time, and the gateway key's own budget.

After the first batch up to 3 earlier inputs (first, middle and last of those observed) are submitted again, never more than half of the remaining training attempts. They count as target attempts and as valid training observations, are exported with attempt `REPEAT`, and are scored once per distinct input. A different price ends the run as `TARGET_NONDETERMINISTIC`. Equal prices do not show that a target is deterministic.

### Retention
A run that was never executed lasts 15 minutes (so does its idempotency key). From execution, run data lasts until 24 hours after creation, and at least 1 hour after execution starts. Challenge links expire after 24 hours; stored evidence stays readable, and compare then reports the target unavailable.

### Custom Blind Challenge (popup)
Open `<target origin>/editor/handoff` with `window.open` directly from a click, **without** `noopener`.
It exists only when the target has `RULEZERO_PUBLIC_ORIGIN` set. After the judge creates a challenge it posts
`{type:"legacymart.challenge", version:1, challengeUrl, expiresAt}` to that one origin. Check every message
with `parseChallengeHandoff` (`apps/web/src/shared/challenge-handoff.ts`): exact origin, the window you
opened, exact shape. Settings are typed only on LegacyMart. If the popup is blocked, offer the manual link.
