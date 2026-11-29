# 06 | HTTP API, durable state and lifecycle

## HTTP contract (same origin; Node runtime)
Mutations require exact configured Origin, JSON content type, signed anonymous owner cookie (except session bootstrap), size <=16 KiB. HttpOnly Secure SameSite=Strict cookie, dev HTTP exception only. Owner-scoped reads/writes, 404 for missing/foreign runs; no CORS wildcard, no cache. Limit export 1 MiB. Validate all DTOs. Public no-login is compatible with anonymous owner capabilities.

| Method/path | Input | Result |
|---|---|---|
| POST /api/session | {} | 200 `{ready:true}`; cookie, no login |
| GET /api/health | none | 200 `{status:"ok"}` or 503; checks required config/storage, no paid calls |
| POST /api/runs | StartRun + Idempotency-Key UUID | 202 `{runId,status:"QUEUED"}`; replay same request returns same run; conflict 409 |
| POST /api/runs/{id}/execute | {} | held-open bounded request; 200 terminal snapshot on completion, 202 if already active, terminal snapshot if already terminal; 429 if admission denied |
| GET /api/runs/{id} | none | RunSnapshot; reconciles expired lease if needed |
| GET /api/runs/{id}/events?after=0 | nonnegative int | `{events,nextAfter,hasMore}` max 100 ascending |
| POST /api/runs/{id}/cancel | {} | 202 `{status}`; idempotent |
| POST /api/runs/{id}/compare | ExperimentInput | 200 `{actualCents,predictedCents,match,observationId,differenceCents}` (predicted minus actual); 409 if no finished run with a frozen model, or busy; 429 quota; 502 with the domain code if the target gives no result (the comparison is used, no retry) |
| GET /api/runs/{id}/export | none | versioned JSON attachment (`contracts/run-export.schema.json`) with model, evidence, usage, holdout, manual cases; any finished run, 409 before; no owner, secret, challenge token or cost |
| POST /api/challenges | {} | 201 `{challengeUrl,expiresAt}`: the server asks the exact target origin's `POST /api/challenges/random`; starts nothing |

**Phase 4 decisions (owner-approved 2026-11-28):** the snapshot's `targetUrl` is `<origin>/challenge/[redacted]`; public snapshot, events and export always carry `costMicrousd: null` with `unknown` (per-call gateway cost stays in the private ledger record for its retention); no new event type or snapshot field (revisions and effective limits are in the export); a never-executed run and its idempotency key expire after 15 minutes; an expired challenge is `TARGET_UNSUPPORTED` with an "unavailable" message; paused or incomplete configuration answers execute and compare with 503 `NOT_READY` and leaves a run queued; `POST /api/session` renews a still valid cookie for the same owner; manual comparisons are counted by their quota of 5 and the global target cap, not within a run's 100 attempts. Run state is under `doc:<id>` because `run:<id>` is the ledger record. Client reference: docs/17-api.md.

StartRun: only exact allowlisted targetUrl and mode ui/api; API disabled unless explicitly enabled. Never accept model alias, credentials, tools, custom budget, arbitrary URL. Run ID UUID, cookie owner HMAC. Client retains idempotency key until create resolves. Execute route uses `runtime='nodejs'`, `maxDuration=300` (documented Hobby Fluid Compute limit; verify actual project), application deadline 180s and 360s lease. Start is intentionally separate from execution; do not launch after sending 202. Client run view triggers execute for QUEUED using stable run ID, holds fetch in an explicit request lifecycle, polls independent snapshot/events 2s while active, backoff network errors, stop terminal. If execution transport fails, show reconnect, query authoritative state; do not blindly start another run. On refresh, if QUEUED and not cancelled it may initiate the same execute once; active duplicate returns 202. Client disconnect may terminate invocation; no promised background continuation. Polling does not call LiteLLM. Cancellation persists flag; execute checks between steps and via short periodic check during long work; finally cleanup. Queued cancellation terminalizes directly. Manual compare max 5 per run, own short invocation, fresh context, same global target budget and browser lease, no holdout mutation. Use fixed attempt id for dedupe or reject duplicate in-flight request.

## State machine
QUEUED -> DISCOVERING -> COLLECTING -> INFERRING -> CHALLENGING -> (COLLECTING/INFERRING/VERIFYING) -> VERIFYING -> COMPLETE/PARTIAL. INFERRING -> VERIFYING only if challenge attempted or blocked; explain. Active -> FAILED/CANCELLED/PARTIAL on errors. COMPLETE means required stages and at least 20 valid independent tests, not perfect accuracy. Below 90% explicitly low-match. PARTIAL means incomplete work/insufficient evidence. Terminal immutable except manual comparisons; never alter frozen model/hash/holdout. Use monotonic local deadline and UTC ISO persisted timestamps. Do not automatically resume a crashed paid invocation.

## Persistence — Upstash Redis via Vercel Marketplace
Use official REST SDK, server-only; verify installed SDK supports atomic Lua `EVAL` and TTL. One durable DB/namespace shared by approved local real runs and Vercel production to prevent budget reset. Test namespace separate, fake model only. No Redis credentials in target or client. No production process-memory state beyond current invocation. No SQLite/files as persistent storage. Key prefix `rz:v2:<contestId>:` stable across deployments; never reset to regain quota. IDs validated before constructing keys. Use TTL 24h for owner/run/event/evidence/idempotency data (active run retained until terminal/expiry); contest counters survive through key validity/evaluation; no expiry during contest. Bound storage and poll commands; no KEYS scan or unbounded event list.

| Key suffix (example) | Value / limit |
|---|---|
| `run:<uuid>` | owner hash, request hash, snapshot, lease token, created/updated times, cancel flag, frozen model, expiry; bounded JSON/hash |
| `events:<uuid>` | ordered list capped 500, <=8KiB per event, seq increment atomic |
| `obs:<uuid>` | bounded immutable rows, TRAIN/HOLDOUT/MANUAL, IDs and canonical fingerprints |
| `models:<uuid>` | up to 9 candidates, score/evidence IDs/hash |
| `calls:<uuid>` | call reservation IDs, role/alias, status, actual usage, estimate/unknown, duration |
| `idem:<ownerHash>:<uuid>` | request fingerprint + run ID, TTL 24h |
| `active` | unique run/lease token, TTL 360s, one global browser/AI execution |
| `budget` | contest total + development/judging consumed/reserved calls, cost microUSD, target counts; persistent |
| `rate:<scope>` | bounded fixed/sliding window counters, TTL; global request cap and owner limits |

### Required atomic operations (Lua or equivalent transaction with CAS)
1. create: idempotency same hash returns original ID, changed hash 409; owner queue cap (one queued/active per owner), set snapshot/TTL.
2. admit: verify owner, QUEUED state, no valid active lease, unpaused, shared global/phase/run envelope, rate limits; acquire unique fencing token and TTL, set active stage, reserve bounded model calls and conservative cost envelope if known. Duplicate never starts work. Avoid queue accumulation; busy returns 429 and leaves queued short-lived.
3. append: compare active lease token + run status; increment seq, append event and observation/state atomically. Bound payload/length before dispatch. No stale writes; use version or CAS for cancellation flag.
4. reserve/settle: check lease, deadline, per-run/global/phase tokens/calls/cost and rolling global request limit before provider dispatch; consume call exactly once; reserve cost before call; known actual lower cost may release difference if verified, ambiguous/unknown charge keeps reservation consumed; duplicate settlement idempotent. Unused run envelope released only once on confirmed terminal. On expiry conservatively retain uncertain run envelope rather than refund. Manual operations reserve target attempts before call.
5. finalize: CAS active lease and nonterminal state; commit terminal snapshot/event; release unused confirmed reservation and lock only if token matches. Cleanup failure cannot permit stale worker writes.
6. reconcile: read active run; if its deadline/lease has expired and no matching live lease, atomically mark INTERRUPTED/PARTIAL (FAILED if no evidence), retain uncertain spend, clear only matching lock. Never revive. Redis failure before paid call -> fail closed; during run -> abort model/browser and stop, show temporary storage error; expired state can reconcile later.

Atomicity tests must simulate concurrent creates/executes, cancel vs finalization, duplicate settlement, TTL/lease expiry, old writer, Redis unavailable, deployment restart. Avoid transactions that split read/check/write across network calls. Use integer counters/microUSD, safe bounded values. Owner cookie signed with random >=32 bytes; no token in URL/localStorage, no raw IP retention (per-address limits store only an expiring keyed hash, docs/17). Rate limits separate polls/creates/paid executions; client resetting cookie does not reset global limits. No raw prompts, hidden config, browser HTML, screenshots, headers or credentials stored. Target challenge path opaque ciphertext; keep only required URL in run state and redact in logs/export if not needed. Use separate target key and no shared data store.

## Events
Preserve `contracts/run-event.schema.json`: monotonic seq, run_started, stage_changed, agent_decision, experiment_result, candidate_scored, counterexample, model_frozen, verification_progress, usage_updated, run_ended, warning. Agent event includes actual model alias (server assigned) and correlation ID, not raw prompt or reasoning. Usage event includes actual provider counts if present, cost source and unknown if incomplete; additional by-model totals in snapshot/export are optional until contract added. Poll uses authoritative snapshot + cursor; dedupe by seq. Event max 8KiB and 500, payloads bounded; no fake progress.

## Errors
`{error:{code,message,retryable,requestId}}`: 400 INVALID_INPUT; 403 ORIGIN_DENIED; 404 NOT_FOUND; 409 CONFLICT; 429 BUSY/RATE_LIMIT/BUDGET_EXCEEDED; 503 NOT_READY/STORAGE_UNAVAILABLE; 500 INTERNAL. Domain: TARGET_BLOCKED, TARGET_RATE_LIMITED, TARGET_UNSUPPORTED, TARGET_TIMEOUT, TARGET_NONDETERMINISTIC, OUTPUT_PARSE_FAILED, MODEL_AUTH, MODEL_RATE_LIMIT, MODEL_INVALID_OUTPUT, MODEL_TIMEOUT, BUDGET_EXCEEDED, DEADLINE_EXCEEDED, CANCELLED, INTERRUPTED, INSUFFICIENT_EVIDENCE. Redact errors; do not relay raw provider response. A failed paid call still counts. No automatic replay of ambiguous charges.
