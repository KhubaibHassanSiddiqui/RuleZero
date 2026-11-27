# 02 | Architecture — Vercel-only application hosting

## Decision record (v2, supersedes container design)
- ADR-01: TypeScript, Next.js App Router with Node.js runtime, React, Tailwind, shadcn/ui, Zod, Vitest, Playwright, OpenAI-compatible SDK. Node 22 LTS (or a verified supported LTS >=20); pnpm workspace and lockfile. Pin working browser versions after deployment spike. No separate Python service, Docker host, RAG or vector database.
- ADR-02: Two Vercel projects from one personal public repository: `apps/web` (RuleZero) and `apps/target` (LegacyMart). Both production URLs public. Vercel Fluid Compute Node functions; no self-hosted service, background process or persistent local filesystem. Upstash Redis via Vercel Marketplace is the selected durable data integration, not a separate app host. Verify permission/free quota/availability first. No outside browser service. If Marketplace storage is prohibited/unavailable, stop public paid execution; do not substitute process memory for a global budget. Ask organizer whether integrated durable storage is allowed.
- ADR-03: Single bounded execution invocation per run, client initiates explicitly and holds HTTP request open; progress stored in Redis and polled independently. No after-response worker, no `waitUntil` dependency, no WebSocket. Function `export const runtime = 'nodejs'; export const maxDuration = 300;` on execute route; verify actual Hobby/Fluid limits. Application deadline 180s, with cleanup time before platform cutoff. Browser stays in that invocation only. Redis lease expires after 360s; no automatic paid retry or takeover.
- ADR-04: Browser-first using `playwright-core` and a pinned serverless Chromium build (`@sparticuz/chromium` candidate). Local Playwright installed Chromium; production launch smoke mandatory. Browser-only reads rendered UI and submits via browser; no API replay. Explicit API fallback uses same isolated synthetic target if browser spike fails, removes UI-only claim.
- ADR-05: Runtime model router uses organizer-approved Sonnet and Haiku aliases only. Deterministic calculations, restricted DSL, normalized structured agent decisions and real tool dispatch. See docs/13-litellm.md.
- ADR-06: Target challenge is immutable authenticated encrypted token; separate target project key, independent oracle. No target DB needed; RuleZero Redis contains only opaque reference, observed data and inference, never plaintext configuration. Public source repo is not a secrecy boundary: no agent filesystem/GitHub access; evaluator-generated settings are unknown at runtime.

## Diagram
```mermaid
flowchart LR
  U[Evaluator browser] --> W[Vercel RuleZero UI / API]
  U --> T[Vercel LegacyMart editor and quote UI]
  W --> R[(Marketplace Redis: jobs, evidence, global budgets)]
  W --> E[Bounded execute invocation]
  E --> A[Discovery / Experiment / Hypothesis / Adversarial agents]
  A --> L[SSI LiteLLM gateway]
  E --> B[Chromium context + typed tools]
  B --> T
  E --> D[Pure DSL / scoring / holdout]
  E --> R
  W --> R
```

## Responsibilities and dependencies
| Layer | Does | Never does |
|---|---|---|
| UI | Accessible run controls, polling, evidence, comparison, export | Model calls, raw secret or oracle access |
| Route handlers | Validate requests, authorization, rate limits, DTO mapping | Business reasoning, arbitrary fetch, background jobs |
| Application | State transitions, lease, run execution, budgets, tool dispatch | React, raw provider SDK, target implementation |
| Domain | Types, DSL, scoring, canonical inputs, holdout, invariants | I/O, globals, model arithmetic |
| Ports | BrowserPort, ModelPort, RunRepo, Clock, Random, TargetCatalog | Concrete dependencies |
| Infrastructure | Redis/Lua, model client, Playwright, signed session, logs | Invent domain behavior or expose secrets |
| Target | Editor, token seal/open, independent oracle, form | Read RuleZero Redis or call LiteLLM |

Use explicit factory injection, server-only modules, narrow typed ports, immutable domain types. Never import target code into web runtime. Public contract types may be shared. Validate schema parity; centralize limits. Store only safe evidence, timestamps and normalized model usage. Browser receives only exact target URL and minimal process env; never pass model/Redis/session credentials. Network policy limits navigations/resources to owned target, no arbitrary hosts. Serverless Chromium flags are not a security sandbox; this controlled target constraint is mandatory.

## Repository layout
```text
rulezero/
  CLAUDE.md  AGENTS.md  PROMPT.md  TASKS.md  README.md
  apps/
    web/
      app/                    # landing, lab, run/[id], route handlers
      components/             # design primitives, accessible shared UI
      features/run/           # client state, polling, view models
      src/server/
        domain/               # pure DSL/scoring/state/verification
        application/          # orchestrator, budget, exports
        ports/                # browser/model/repository/clock/random
        infrastructure/       # Redis, Lua scripts, browser, model, session
        agents/               # role prompts, policies, decision parsing
        config/               # server-only config/limits/catalog
      tests/
      next.config.ts
      package.json
    target/
      app/                    # editor, challenge, target quote API
      src/server/             # independent oracle, token crypto, validation
      tests/
      package.json
  packages/contracts/         # public types/validators ONLY, optional
  docs/ contracts/ fixtures/
  pnpm-workspace.yaml  package.json  pnpm-lock.yaml
  .github/workflows/ci.yml
```
Use `apps/web/.env.local` and `apps/target/.env.local` for Next.js local development. Do not commit either. Vercel projects have distinct environment variables; target never gets LiteLLM, Redis or web session secret. Enable workspace files outside root only as needed; prove both builds from their configured root directories. Prefer one small workspace package or local contract validators rather than complex monorepo infrastructure. No SQLite, native DB binaries, persistent files or production singleton state.

## Invocation lifecycle
1. Session cookie established; POST /api/runs creates owner-bound QUEUED run and idempotency mapping, returns ID immediately. No model calls yet.
2. Client navigates to run view and POSTs `/api/runs/{id}/execute` exactly once (idempotent server). Atomic execution admission acquires lease, checks shared phase/global budgets, reserves allowed call envelope. This request remains open while bounded run executes; client polls state/events in parallel. It returns terminal snapshot or safe error. No fire-and-forget invocation. Reloads may issue same execute request only if still QUEUED; active/terminal duplicate does not restart or charge.
3. Inside invocation: discover -> experiments -> inference -> adversarial probes -> revise -> freeze -> independent holdout -> final report. Each tool/model result commits safe state + event with lease token. Cancellation route sets durable flag; check it between operations and during long model wait via bounded polling; AbortSignal and finally close browser. Cancel client UI does not simply abort connection.
4. If invocation dies, poll marks INTERRUPTED/PARTIAL after lease expiry (atomic fenced update); never resume uncertain model calls automatically. Retain reserved uncertain spend and reconcile manually; no stale writer can overwrite terminal state. New run only after expired/released lease and budget check.
5. Manual comparison is separate short Node invocation with its own fresh browser/lock and target budget; no model calls. Export reads persisted data only.

```ts
interface BrowserPort {
  inspect(signal: AbortSignal): Promise<UiSnapshot>;
  configure(mapping: WorkflowMapping): Promise<void>;
  execute(input: ExperimentInput, signal: AbortSignal): Promise<Observation>;
  close(): Promise<void>;
}
interface ModelPort {
  decide<T>(request: AgentRequest<T>, signal: AbortSignal): Promise<DecisionResult<T>>;
}
// RunRepo: create, admit, appendAtomic, ownerRead, requestCancel,
// reserveCall, settleCall, finalize, reconcileExpired; all writes fenced.
```
Dependency adapters should be replaceable in tests. Pure rule engine and verifier never call LLM. See 06 for transaction semantics and 14 for deployment spike.
