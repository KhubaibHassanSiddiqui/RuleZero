# RuleZero | Development specification v2
**27 November 2026 · Claude Code / Vercel-only / SSI Agent-A-Thon**

No source code. No documentation. Just working software (for the supported controlled workflow). RuleZero interacts with authorized synthetic software, infers executable rules, attacks hypotheses with counterexamples and independently measures the result. Not a universal decompiler or proof of equivalence.

## Start here
1. Extract all contents of this pack into your personal GitHub project root (including dotfiles). Use only your own repo and Vercel account. Read `CLAUDE.md` and `AGENTS.md` before starting Claude Code.
2. Read `docs/10-delivery.md` for the full Windows setup and 24-hour process, `docs/13-litellm.md` for exact organizer limits, and `docs/14-vercel.md` for deployment. Paste **Phase 0** in `PROMPT.md` into Claude Code (Accept Edits). Use `TASKS.md` and `IMPLEMENTATION_STATUS.md` for the handoff between sessions.
3. Human fills ignored `apps/web/.env.local` and `apps/target/.env.local` from separate templates, never share key in chat. Phase 0 proves actual Vercel Chromium, durable Redis and gateway aliases/usage before paid flow. Deployment uses two Vercel projects from one personal public repo, no other app host; Marketplace Redis is an explicit dependency to confirm. No local SQLite or background server.
4. Implement one phase at a time, review changes and run relevant gate. Keep paid dev calls small, reserve judging budget, no fake live output. Only after core works polish UI and consider stretch.

## Specification map
| File | Purpose |
|---|---|
| CLAUDE.md, AGENTS.md | Claude Code instructions, safety, engineering conventions |
| PROMPT.md, TASKS.md, IMPLEMENTATION_STATUS.md | Phase prompts, checklists, evidence tracker |
| CHANGELOG.md | Changes from original pack and document validation |
| docs/01-product.md | Product scope and acceptance IDs |
| docs/02-architecture.md | Vercel-only architecture, layered code and invocation lifecycle |
| docs/03-target-browser.md | Independent target, encrypted challenge, browser tools and protection policy |
| docs/04-agents.md | Four role contracts, tool orchestration, feedback loop |
| docs/05-rule-engine.md | Exact rule semantics, exploration, scoring and holdout |
| docs/06-api-data.md | HTTP contracts, Redis atomic operations and lifecycle |
| docs/07-ui-ux.md | Visual design, layouts, components, accessibility |
| docs/08-security.md | Threat model, public budget and data protection |
| docs/09-testing.md | Test matrix and release gates |
| docs/10-delivery.md | Complete setup, two-day roadmap, release and submission |
| docs/11-commercial.md | Commercial positioning and roadmap |
| docs/12-references.md | Source basis and assumptions |
| docs/13-litellm.md | Exact gateway URL, allowed model routing, $25 reserve and 60 RPM |
| docs/14-vercel.md | Deployment roots, serverless browser spike, fallback and operations |
| docs/17-api.md | HTTP API reference with synthetic examples |
| contracts/ | 11 machine-readable schemas and invariants |
| fixtures/ | Synthetic offline examples (never model seed or live result) |
| .env.web.example, .env.target.example | Separate server env contracts, no secrets |

## MVP
P0 = genuine blind browser exploration of one deterministic pricing form; four live LiteLLM agents, batch experiments, falsification/revision, independent holdout, editable hidden challenge, public dashboard, actual evidence and usage, no login, durable global spend limits. API-only fallback explicitly labeled if Vercel Chromium blocked; still agentic, but does not pass UI-only product requirement. P1 behavioral diff, second domain, benchmark, generated test source. P2 enterprise extensions and licensing. Protect $25 nonrefilling total ($8 proposed dev, $15 judging, $2 contingency), 60 RPM gateway cap, approx 29 Dec key validity. Actual pricing not provided; confirm before public paid use. No real calls in CI.

## Generated source code (Phase 5B)
**Reverse-engineer software behavior. Reconstruct business logic. Generate portable source code.** The workflow is Discover → Experiment → Infer → Challenge → Verify → Generate. A finished run's inferred rule model can be viewed, copied and downloaded as C# (.NET 8+), TypeScript (ES2020+), Python (3.10+) or Java (17+), one file each or all four as a ZIP. The translation is ordinary deterministic code in the browser: no additional AI call. Each file stands alone. It reproduces the **inferred model**, not the original application's source code, and is only as accurate as that model's independent verification shows. Scope is the one supported pricing domain and rule language (docs/05); this is not general source-code migration. `pnpm test:parity` needs a .NET 8+ SDK, a JDK 17+ and Python 3.10+ in addition to Node.

## Status
Phases 0-3 are complete (G0, G1 and G2 passed; G2 on one hosted run on one synthetic challenge). The Phase 4 durable backend and API (docs/17-api.md) are implemented and tested offline; IMPLEMENTATION_STATUS.md records what is and is not yet verified. The Phase 5 web dashboard is built and deployed; its G4 UI gate passed on local and CI test-double evidence, with hosted checks of served pages only. G3 is not passed: no executing run has been shown on the deployment. Public paid execution is disabled: while runs are paused, a visitor cannot run a live discovery. No benchmark or customer validation performed. Organizer alias spellings/price/balance, Vercel storage permission/quota, browser compatibility and remaining deadline must be verified. No guarantee of bug-free software or winning; actual tests and incognito production acceptance are gates. v2 supersedes prior host/container plan; use this pack only, do not merge old conflicting architecture files.
