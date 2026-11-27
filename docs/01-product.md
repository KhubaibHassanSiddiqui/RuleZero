# 01 | Product requirements

## Product narrative
A modernization consultant receives a working but undocumented pricing application. RuleZero learns observable behavior without implementation access. It discovers form inputs and result fields, generates experiments, builds competing executable models, seeks counterexamples, and independently tests a selected model. Export the reconstructed rules and evidence as a reusable migration artifact. The differentiator is a blind, falsifiable, reproducible workflow, not an unsupported world's-first claim.

### Personas and jobs
- Evaluator: open public URL, create a secret challenge, run without login, inspect real agent decisions and verify a fresh input within minutes.
- Modernization engineer: replace manual reverse engineering with evidence-backed rules and a portable model; inspect failures and unsupported behavior.
- QA lead: generate regression cases and compare releases; P1 semantic diff, P2 continuous monitoring.
- Delivery executive: assess reusable SSI IP, potential billable discovery, cost and delivery risk. No claim of actual savings before a pilot.

## Requirements / acceptance matrix
| ID | Priority | Requirement / observable acceptance |
|---|---|---|
| R01 | P0 | Public dashboard without login; seeded examples and custom challenge; no client data. |
| R02 | P0 | Separate target service; evaluator configuration is hidden from RuleZero; immutable challenge during a run. |
| R03 | P0 | Accept approved challenge URL only. Playwright opens it, extracts visible labels, types, choices, bounds, actions and output candidates; no endpoint/spec/source supplied. |
| R04 | P0 | Real LiteLLM calls for Discovery, Experiment, Hypothesis and Adversarial roles. Each role has distinct validated actions, objective and context. |
| R05 | P0 | Agent-selected experiment batches executed via actual target UI. Real observations stored with IDs, input/output, status, timestamps, provenance. |
| R06 | P0 | Hypothesis agent emits executable bounded RuleModelV1 JSON. Validate before interpreting; compare against evidence and maintain competing candidates when available. |
| R07 | P0 | Adversarial agent chooses informative counterexamples. Mismatch is forwarded to hypothesis agent; actual revised model rerun. No forced/fabricated failures. |
| R08 | P0 | Independent holdout generated without model-agent access; display exact matches / valid tests, coverage summary, errors and unresolved cases. |
| R09 | P0 | Manual comparison using fresh valid inputs; both live original and replica outputs shown. Not included in prior holdout score. |
| R10 | P0 | Live event log, stage indicators, evidence tables, model revisions and measured usage; partial, failed and cancelled states; no fabricated metrics. |
| R11 | P0 | Download JSON evidence/model/holdout bundle; clear observed-vs-inferred labels, limitations, model hash and version. |
| R12 | P0 | Public abuse controls: allowlist, isolated contexts, validated actions, local/global budgets, no arbitrary code, no secret leakage. |
| R13 | P0 | Vercel production URL and public personal GitHub repo; incognito end-to-end, visible failure handling, accessible mobile layout, judging allowance reserved. |
| R14 | P1 | Behavioral diff: compare two frozen challenge versions, replay identical inputs, report evidence-backed rule deltas. |
| R15 | P1 | Fair baseline: single-agent vs multi-agent and/or deterministic sampling under same cost and observation budget. No superiority claim without data. |
| R16 | P1 | Second supported workflow (shipping), generated regression source export, shareable non-sensitive run summary. |
| R17 | P2 | Enterprise connectors, auth, client-side runner, private deployment, billing, audit controls, scheduled monitoring. |

### MVP user journey
Landing -> Create challenge on target (preset or custom) -> open target and manually try it -> copy challenge URL -> RuleZero preflight -> Start -> visible agent activity -> inspect results and evidence -> enter blind manual test -> export -> optional compare another version. The target editor must not be accessible to the automated discovery context. No login required; use anonymous session capabilities rather than user accounts.

### Definition of product success (not promised)
- On at least three seeded hidden challenge configurations, complete the public UI-only flow; target 90%+ exact match on 30 valid unseen cases each, including edge cases where testable. Record failures honestly. At least one challenge should demonstrate a real rejected hypothesis followed by improved training fit and fresh holdout evaluation.
- Target p90 <= 180s on a 3–5 input deterministic sandbox; measured model calls <= 12 (absolute schema ceiling 15), total tokens <= 40k when reported (absolute ceiling 50k), target calls <= 100 inclusive of manual test exclusions described in spec. If limits prevent completion, partial is valid but not a verified success.
- No leakage of hidden configuration, API key or real data. No unresolved critical/high severity defects. Public live flow must not rely on replay.

## Non-goals / constraints
No arbitrary site exploration, CAPTCHA bypass, production transactions, inaccessible backend discovery, password/credential collection, desktop/mobile automation, unrestricted browser navigation, arbitrary code execution, claims of full source recovery or equivalence, compliance certification, full ERP reconstruction, RAG/vector DB, multi-tenant billing. The target rule family is constrained and the input space finite for the demo. Human approval is required for production use. API-only fallback must be labeled and is not evidence of UI discovery. These limits preserve a feasible two-day build.
