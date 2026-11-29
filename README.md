# RuleZero
**Discover what software actually does.** SSI Agent-A-Thon prototype.

- **Try it:** https://rulezero-web.vercel.app (no login, installation or API key)
- **LegacyMart, the demo app it investigates:** https://rulezero-target.vercel.app
- **Source:** https://github.com/KhubaibHassanSiddiqui/RuleZero

## What it does, and for whom
For teams that must understand or replace software whose pricing rules are undocumented. RuleZero experiments with a **running pricing form** through its web page, writes the rules it infers, tries to break them, tests them on inputs the agents never saw, and turns them into source code. It does not read the application's source code or use its API.

It works with **two forms only**: LegacyMart (our own synthetic app) and Package Calculator (developed and hosted by [someone else](https://github.com/DevThompsxn/package_shipping), MIT licence; its author has not endorsed this use). It does not work with other websites. Matching sampled inputs is evidence, **not proof** that the rules equal the application.

## Try it (about 3 minutes)
Use made-up values only. A run usually takes 1 to 2 minutes and stops after 3. **Keep the run tab open.**

### LegacyMart
1. Open https://rulezero-web.vercel.app and click **Start Discovery** (Instant Discovery). It creates a challenge with hidden pricing settings.
2. Read **Your result** at the top of the run page, then open the rules, the test results and the generated code.
3. Use **Try your own input** to compare the real price with the rules' prediction (up to 5 per run).

To choose the hidden settings yourself, use **Custom Blind Challenge** on the same page.

### Package Calculator
Click **Start Discovery on Package Calculator** under "Independently developed application".

> **If you try the calculator by hand, reload it before every calculation.** In our checks, calculating again without reloading gave a higher price: part of an earlier calculation seems to carry over (likely a bug; its cause was not examined). RuleZero reloads before every submission, so its results describe a freshly loaded page.

### If something else happens
| You see | Meaning and what to do |
|---|---|
| **Another run is executing** | One run executes at a time across all visitors. Yours stays queued: wait a few minutes, then execute it from its run page. |
| **You already have a run waiting or running** | Open that run and finish or cancel it. A run that was never started frees the slot after up to 15 minutes. |
| **Partial** | The run did not finish all of its work, for example because a model reply was cut off. What was recorded is shown. Read the run notes, or start a new run. |
| **A low match** (under 90%) | The inferred rules differ from the real prices too often: do not rely on them. The misses are listed. A new run may do better or worse. |
| **No verified score** | No usable test on unseen inputs happened. Accuracy is unknown, not zero. |
| **The connection to the execution broke** | Leave the page open while it reconnects. Known fault: it also appears if Vercel's firewall refuses the start, although nothing is running. |
| **A request or run limit, or "temporarily unavailable"** | Wait and try again. The model budget is fixed, so live runs may be paused or run out. |

## How it works
**Inspect → Experiment → Infer → Challenge → Verify → Generate.**

| Agent | Model alias | Job |
|---|---|---|
| Discovery | `claude-haiku` | Maps form fields to pricing inputs. LegacyMart only |
| Experiment | `claude-haiku` | Chooses inputs to try |
| Hypothesis | `claude-sonnet-5-5` | Proposes and revises the pricing rules |
| Adversarial | `claude-sonnet-5-5` | Chooses inputs meant to prove the best rules wrong |

LegacyMart uses four agents. Package Calculator uses three: its form controls are listed in advance, with no pricing information.

**Agents only make choices. Plain code does the rest:**
- checks every agent reply, runs the real browser, and records every price or error shown;
- scores each candidate rule set against the recorded prices;
- enforces limits: per run 12 model calls, 40,000 reported tokens, 100 target submissions (30 kept for verification), 3 rounds, 180 seconds;
- freezes the final rules, then tests them on unseen inputs the agents never see.

**Searching and correcting by code.** Before freezing:
- **Threshold search** (LegacyMart): code may make up to 12 extra real submissions to find the amounts between which a rule starts. No model call.
- **Threshold adjustment** (both apps): if the best rules miss a recorded price, code may move number thresholds so that more recorded prices match and no matched one is lost.
- **Value correction** (LegacyMart): likewise, code may change rates, surcharges or the cap of rules the agents wrote. It adds no rule. Not yet seen in a recorded real-model run.

Corrections use training data only, never verification inputs. A corrected model is labelled as code's own work and is **not challenged again**. Code cannot find a rule or condition that no agent proposed.

**Generated source.** A finished run's frozen rules can be viewed, copied and downloaded as **C# (.NET 8+), TypeScript (ES2020+), Python (3.10+) or Java (17+)**, one file each or a ZIP. Ordinary code in the browser translates them; no AI call is made. The files reproduce the **inferred rules**, not the application's original source, and are only as accurate as that run's verification shows. Cross-language parity tests with synthetic models run in CI (`pnpm test:parity`); they test the generator, not your particular file. Python 3.10 itself has not been run.

## Recorded results
"Exact" means unseen inputs whose price matched exactly, out of those that got a price. Each run is a different build and challenge, so this is **not a success rate or a benchmark**.

**The deployed code is `061b4a3`. No run on it, or on `b3a6176`, has a recorded score.** Every result below comes from an earlier build, and `061b4a3` changed run, export and limit code.

### Hosted runs
| Run | App | Build | Status | Exact | How it was checked |
|---|---|---|---|---|---|
| `71893689` | LegacyMart | `2fd9d0e` | Failed: reply cut off | no score | Evidence file read; 0 target submissions |
| `5d87a43e` | LegacyMart | `38a8f00` | Partial: reply not JSON | no score | Evidence file read in part |
| `80811c03` | LegacyMart | `86912ea` | Complete | **30/30** | Recomputed from the evidence file with this repository's own evaluator (not a second implementation); temporary owner-only entry point |
| `52046859` | LegacyMart | `32e8de3`¹ | Complete, low match | **26/30** | Owner's export, separate evaluator |
| `9224c09a` | LegacyMart | not recorded | Cancelled | no score | Owner's export |
| `20d1901c` | LegacyMart | `4c6da68` | Partial | **28/30** | Owner's export, separate evaluator |
| `f1a00b97` | LegacyMart | `6f8c562` | Partial, low match | **23/30** | Owner's export |
| `9e28f7f3` | LegacyMart | `d69f993` | Complete | **30/30** | Owner's export, separate evaluator; used the threshold search and one threshold adjustment |
| `a02cbffb` | Package Calculator | `4c6da68` | Complete | **30/30** | Owner's export, separate evaluator |

¹ The planned build; the export does not record it.

### Local run (not hosted evidence)
| Run | App | Build | Status | Exact | How it was checked |
|---|---|---|---|---|---|
| `a2964f5d` | Package Calculator | local, commit not recorded | Partial: interrupted (owner reports a power cut) | **24/24** (fewer than the planned 30) | Owner's export, separate evaluator |

The "separate evaluator" checks were offline and made during AI-assisted development, not by an independent person. Details are in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md). The owner also reports one public test after judge access opened; it has no run ID or export on record, so no score is given.

## Known limitations
- **Scope:** two forms, small input ranges (listed on the site), deterministic pricing only. A rule outside the supported rule language cannot be recovered.
- **Results vary.** Runs can end partial or with a low match. Agreement on 30 sampled inputs does not prove equivalence.
- **Public and unauthenticated:** anyone with the link can start paid runs on a fixed, non-refillable model budget. There are no per-network-address limits in the app (owner decision). The app counts calls, not money; the gateway key's own budget is the money limit, and its enforcement is untested. The key expires about 29 December 2026. Run records expire after about 24 hours.
- **Browser risk:** on Vercel the third-party page runs with the serverless browser's relaxed flags; request routing is the guard ([docs/08](docs/08-security.md)).
- **Open faults:** an intermittent adapter-lifecycle browser test failure; a hung-browser cleanup item; the wrong "connection broke" message when Vercel's firewall refuses a start.
- **Not done or not shown:** no independent human review; the `061b4a3` fixes had no separate review; screen readers, other browsers and real devices were not systematically tested; rollback to older code, and automatic deployment after a rollback, are not shown; no backup recording is on record. The latest local parity run could not execute C# (Windows Application Control blocked it); it passed in CI.
- **No benchmark or customer validation.** No claim that the app is free of bugs.

**Roadmap only, not built:** behavioral diff between two inferred models, more applications, richer rule types, enterprise controls ([docs/11](docs/11-commercial.md)).

## Local setup (Windows PowerShell)
Needs Node 26, pnpm 12.23.0 and Gitleaks (the Git hooks block without it). `test:parity` also needs a .NET 8+ SDK, JDK 17+ and Python 3.10+.

```powershell
winget install --id Gitleaks.Gitleaks --exact
```
```powershell
pnpm.cmd install --frozen-lockfile
```

Copy `.env.web.example` to `apps/web/.env.local` and `.env.target.example` to `apps/target/.env.local`, and fill them in your editor. Both are ignored by Git; never commit or share them. Keep `RUNS_PAUSED=true` unless you intend to make paid calls. A live run needs an Upstash Redis store, a LiteLLM key for the configured gateway and call caps ([docs/13](docs/13-litellm.md), [docs/14](docs/14-vercel.md)). Do not point local development at production Redis.

```powershell
pnpm.cmd dev
```

The web app runs on port 3000 and LegacyMart on 3001. Checks (tests make no paid calls):

```powershell
pnpm.cmd lint
```
```powershell
pnpm.cmd typecheck
```
```powershell
pnpm.cmd test
```
```powershell
pnpm.cmd build
```
```powershell
pnpm.cmd exec playwright install chromium
```
```powershell
pnpm.cmd test:e2e
```
```powershell
pnpm.cmd secrets:tree
```

`test:e2e` needs the build first and ports 3000 and 3001 free. Hosting is two Vercel projects (`apps/web`, `apps/target`) with Marketplace Redis; every push to `main` redeploys both.

## Specification map
Contributors and coding agents: read [CLAUDE.md](CLAUDE.md) and [AGENTS.md](AGENTS.md) first. [TASKS.md](TASKS.md) is the implementation order. Some documents are the original plan; where they disagree, newer records in IMPLEMENTATION_STATUS.md describe what was built.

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
| docs/10-delivery.md | Setup, roadmap, release and submission |
| docs/11-commercial.md | Commercial positioning and roadmap |
| docs/12-references.md | Source basis and assumptions |
| docs/13-litellm.md | Gateway, model routing and spend policy |
| docs/14-vercel.md | Deployment roots, serverless browser and operations |
| docs/15-phase0-runbook.md | Owner runbook (historical in part) |
| docs/16-browser-core-and-targets.md | Browser core and target boundaries |
| docs/17-api.md | HTTP API reference with synthetic examples |
| docs/18-registered-targets.md | Registered applications and the general rule language |
| docs/19-submission.md | Summary, pitch, recording script and submission checklist |
| contracts/ | Machine-readable schemas and invariants |
| fixtures/ | Synthetic offline examples (never model seed or live result) |
| .env.web.example, .env.target.example | Separate server env contracts, no secrets |
