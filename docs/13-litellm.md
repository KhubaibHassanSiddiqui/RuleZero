# 13 | Organizer LiteLLM integration, spend policy and model routing

## Authoritative contest configuration (provided by organizer)
- Base URL: `https://apissidevbuddy-qa.ssidecisions.com/litellm/v1` (already has `/v1`; no duplicate path). OpenAI-compatible endpoints `/models` and `/chat/completions` relative to that base.
- Personal key only in ignored local `.env.local` or Vercel env. Never in Claude Code messages, README, screenshots, logs, browser, CI or Git. Runtime key is not a Claude Code developer authentication key.
- Allowed aliases named in email: `claude-sonnet-5-5` and `claude-haiku` (Haiku 5.5 on backend). Verify exact capitalization/spelling with `/models`; never infer a version suffix or use other providers/models.
- $25 **total nonrefilling** including development and judging; 60 requests/minute; valid until approximately 29 December 2026. Organizer contacts: see the event email (addresses not published). Confirm judging end/key expiry; if judging goes beyond expiry, request organizer guidance, not a personal key.
- Use `max_tokens`, cheap model for simple steps, bounded loops. Account/model rates and remaining balance are not supplied; do not assume public Anthropic pricing equals SSI gateway pricing.

## Model routing
| Role | Default | Max output tokens | Why |
|---|---|---:|---|
| Discovery | Haiku | 500 | Small mapping/unsupported decision |
| Experiment | Haiku | 900 | Structured batch or search action |
| Hypothesis | Sonnet | 2400 | Multi-candidate executable rules and revision |
| Adversarial | Sonnet | 1100 | Targeted counterexamples and disagreement |
| Formatting/verification | no model | 0 | deterministic display and comparison |

**Experiment and Adversarial caps (raised 2026-11-29).** They were 500 and 650. In hosted and real-model runs, replies were cut off at exactly those limits (up to 4 of 12 calls in one run, which ended `PARTIAL` when the last call was cut off with none left to repair it). Accepted replies used about 115 to 535 tokens. Why the cut-off replies ran long is not known: raw replies are not stored. A higher cap is not shown to stop truncation until a real run shows it. A later hosted run then used 719 to 735 tokens in three Experiment and Adversarial replies, above their old caps, with no cut-off, and its Hypothesis reply was cut off twice at 1200; that cap was raised to **2400**. At the speed observed (about 7 ms per output token) a full reply stays inside the 25 s request timeout; this is an estimate, not shown. Other limits (12 calls, 40,000 tokens per run) are unchanged.
Escalate Haiku -> Sonnet only once per role/run after a documented capability failure, within same total call/cost caps. Do not downgrade Sonnet automatically or change alias if auth fails. Compact contexts, exact role-specific schema, no full conversation or screenshots. Output cap can be lowered; if truncation occurs, return bounded repair or partial. Prefer compact single candidate over truncated 3-candidate JSON; rank up to three when provided. Agent tool decisions execute real server-side tools even when normalized JSON fallback used; native tool calling optional.

## Gateway adapter
Use `openai` SDK in a server-only module imported only by route/service code. Example of transport (not complete budgeted adapter):
```ts
import 'server-only';
import OpenAI from 'openai';
const client = new OpenAI({
  apiKey: env.LITELLM_API_KEY,
  baseURL: env.LITELLM_BASE_URL,
  maxRetries: 0,
  timeout: 25_000,
});
// Call ONLY after atomic lease/cost/rate reservation and approval policy.
const response = await client.chat.completions.create({
  model: serverAssignedAlias,
  messages: boundedMessages,
  max_tokens: roleOutputCap,
}, { signal });
```
Validate env, exact gateway HTTPS URL, exact model alias allowlist, nonblank key; never accept client-provided aliases. No arbitrary model tools, external tool hosts, automatic SDK retries or raw provider response in logs. Normalize provider usage with `prompt_tokens`, `completion_tokens`, `total_tokens` if present. Verify any cost response headers/fields against actual gateway documentation or organizer; do not assume `/key/info`, cost headers or price metadata are accessible. Treat gateway cost as provider-reported only if reliable. Compute an estimate using verified conservative rates otherwise; if usage missing mark unknown (reservation remains). Do not double-count reasoning tokens already in completion total. Verify max_tokens behavior and whether extra reasoning/cached token billing is included; if not bounded or pricing cannot be established, tighten policy or pause. Distinguish auth 401/403, rate 429, model invalid JSON, timeout and upstream failure. A 429 honors Retry-After only if deadline and explicitly reserved retry permit. No automatic retry on ambiguous paid timeout; one schema repair per decision step and at most two per run (owner-approved 2026-11-28), total cap applies.

## Budget ledger — owner policy, not organizer-defined sublimits
| Bucket | Proposed local cap | Rationale |
|---|---:|---|
| Development (including smoke/validation) | $8 | Protect judging reserve |
| Judging (public after release) | $15 | Dedicated runtime allowance |
| Contingency / estimation error | $2 | Not allocated to normal execution |
| Total local cap | $23 | Gateway $25 is final external ceiling |
These are intended maximums, not guaranteed actual savings. Keep an offline record of prior gateway use and reconcile against organizer dashboard/confirmed balance; before judging adjust judging cap downward if development/other spend consumed more than planned. Never raise total cap above actual remaining funds + already-accounted consumption. At release set BUDGET_PHASE=judging server-side; client cannot choose phase. Use same durable ledger namespace for development and judging, counters survive deploy and restart. Dev and judging caps independently enforced; total cap too. Preview deployments must remain paused or use separate fake test namespace, not a second live budget. Local real calls use same ledger and phase=development. First `/models` check and one explicit smoke only if ledger not yet connected; record actual/upper estimate as imported dev usage before paid workflow. No untracked calls or CI model calls. Manually reconcile actual spent with gateway where available; use organizer support if not.

### Enforcement modes
1. **verified-price (preferred):** owner supplies conservative per-alias input/output USD per million billable tokens and verified max output behavior. Bound normalized request bytes and estimated input tokens, use conservative upper token envelope (e.g. UTF-8 bytes plus verified overhead margin, not an exact tokenizer); include tool schema/system overhead, verified reasoning/cached pricing. Reject oversized contexts, trim old training rows deterministically. Reserve integer microUSD before every provider call: `ceil(inputBound × inputRate + outputBound × outputRate)` when rates in USD/million. Bound output with max_tokens. For an entire run, reserve its maximum call allocation, plus cost envelope if feasible; if cost envelope too high reserve a conservative minimum to complete core, then enforce per-call total and allow partial, never overspend the local cap. Use one documented strategy consistently. If actual valid reported/estimated cost exceeds reserve, charge the excess and pause new calls for reconciliation; gateway cap remains hard stop. If unknown, do not refund the reserved amount. No promises of exact dollar ceiling without verified accounting and token bounds.
2. **conservative-call-cap (exception):** if organizer cannot supply rates, obtain actual spend for small smoke(s) and explicitly approve a conservative per-phase/global paid-call cap and max token settings with owner; label cost unknown and warn that $15 reserve cannot be guaranteed by call count. Document basis and manually reconcile after runs. Do not silently fall back; without approved caps/price or missing Redis, paid public runs fail closed. Never use unverified public rates as fact.

### Runtime budgets
- Runtime 12 calls total inclusive of retries, 40k reported tokens target ceiling, 2,500 input token estimate per ordinary call (hard cap using bounded request envelope; actual token usage can exceed estimate), max 100 target attempts incl 30 held out, max 180s, max 3 inference rounds, one active lease, up to 5 manual comparisons separately, global max target attempts set before release.
- Global <=45 provider dispatches in rolling 60s, via atomic Redis sorted-set timestamps/request IDs or equivalent sliding window; model retries also counted. Organizer limit 60 RPM is authoritative. Set per-phase and global hard call caps only after measured/approved cost; missing cap fails readiness. Prefer at least one full four-role pass and final revision budget before optional extra batch.
- Exact limit checks before each paid request/target attempt; expired lease/cancelled/paused/storage failure -> refuse. Count all paid dispatches even rejected/ambiguous; never reset ledger to extend key. Reconcile stale reservations conservatively. Every actual call records alias, role, duration, usage, cost source and correlation ID, no raw prompt.
- Display real counts on the dashboard. **Owner decision (2026-11-28): gateway spending is private**, so the public API, events and export show run cost as unknown (never zero); per-call gateway cost is kept only in the private ledger record for its retention, and the owner reconciles it. Do not show actual remaining global budget publicly; return polite busy/limit status. Public app must not ask judges to log in or enter their own API keys. Maintain no-login landing and honest labeled replay if key depleted; replay does not meet live requirement.

## Smoke and cost checklist
Owner enters key manually. Run `/models` through local script or PowerShell from env (do not paste literal into history), ensure both allowed aliases; only then one small Haiku and if necessary one Sonnet test with max_tokens (approval), verify shape/usage and JSON decision. Test same code from Vercel production via budgeted owned run, not an unprotected paid smoke endpoint. Record actual calls/cost privately; confirm network reachability and 60 RPM, assigned model permission, current remaining funds. Fake adapters in tests cost zero. Run three fresh challenge validations only if budget permits; if one fails diagnose offline from sanitized evidence, not dozens of paid retries. Budget estimates must include judging and key expiry.
