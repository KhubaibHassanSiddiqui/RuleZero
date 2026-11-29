# Implementation status — fill during development
Do not mark items done from planned work. No credentials, plaintext judge challenge config, live tokens, customer data or raw model prompts here. Exact gateway spend/balance stays in private owner notes.

| Phase | Status | Commit | Checks/evidence | Blockers |
|---|---|---|---|---|
| 0 | **Complete; G0 PASSED 2026-11-27** (with accepted deferrals) | hosted evidence on `0c54457` | Local gate, CI, `verify:g0` 15/15 and removal 2/2 | See "G0: PASSED" |
| 1 | **Complete; G1 PASSED 2026-11-27** | `88546e9`, pushed | Local gate, CI, owner private-window check | None for Phase 1 |
| 2 | **Complete 2026-11-28** (limitations recorded; no named gate) | `eeefb94`, pushed | Local gate, CI, hosted checks 28/28, removal 6/6 | None for Phase 2; diagnostic code removal blocks release |
| 3 | **Complete; G2 PASSED 2026-11-28** (live run 3, after two failed runs; entry-point close-out owner-reported; reliability concerns recorded) | `86912ea` (code); G2 records `db163fb` pushed (owner-approved, 2026-11-28): `ci` run 46129986090 and `secret-scan` run 46129986144 succeeded, both apps deployed; at 14:37 local web 200 paused, target 200, `/api/owner-run` and diagnostic routes 404 without a token the close-out was later pushed as `3f1d2d2`, see "Phase 3 close-out push" | "G2: PASSED" | None for Phase 3; temporary code removal blocks release |
| 4 | **Closed by owner instruction 2026-11-29: backend built, deployed and checked.** G3 was not passed at close; **passed 2026-11-30** by owner decision | `2335332` (code) and the records after it | See "Phase 4 close-out" | Settled: see "G3: PASSED" |
| 5 | **Complete 2026-11-29; G4 UI passed** (UI behaviour on local and CI test doubles; hosted: GET-only checks while paused) | `ef5e17d`, pushed | Local gate, `ci` and `secret-scan` green, hosted GET checks 16/16; see "Phase 5 close-out" | None for Phase 5; open intermittent test failure |
| 5B | **Complete 2026-11-29** (portable source generation; limits recorded) | `7d646d9` (code `f09ccb6`), pushed | `ci` and `secret-scan` green, parity in CI, hosted GET checks; see "Phase 5B close-out" | None for 5B; the developer has no record of the tab operated on the deployment |
| 6 | **Complete 2026-11-30; G3, G4 and G5 passed by owner decision** (gaps recorded) | `061b4a3`, pushed (hosted runs recorded by the developer were on `32e8de3`, `4c6da68`, `6f8c562` and `d69f993`) | `ci`, `secret-scan` green; see "G4 and G5: PASSED", "G3: PASSED" and the Phase 6 records | Open items accepted by the owner: see "G4 and G5: PASSED" |
| 7 | **In progress 2026-11-30:** judge README and submission pack written; not submitted | documents only | See "Phase 7: documents" | Owner: final checks and submission |

## Phase 7: documents (2026-11-30, owner-approved "Yes, go ahead")
- **Changed:** README rewritten for judges (use, agents against code, recorded results with builds and checking method, limitations, setup, spec map); new docs/19-submission.md (summary, pitch, recording script, checklist, what to watch). No code, site text, test, setting or dependency changed. No paid or gateway call, run, hosted request or Redis command.
- **Site text:** UI text searched and the main pages read; not every component reviewed. No "development specification" wording and nothing found that is clearly false. The home page names code corrections for LegacyMart only, although code may also move thresholds for Package Calculator: incomplete, left unchanged.
- **Summary:** corrected from the owner's draft: the earlier hosted LegacyMart scores include the 30 of 30 of run `80811c03` (G2), and no scored run is recorded on `061b4a3`. 525 characters, 529 if line breaks count twice.
- **P7.3 behavioral diff:** not pursued (owner); roadmap only.
- **Not shown:** a backup recording (script only), the submission, a run or export on `061b4a3`.

## G4 and G5: PASSED (owner decision 2026-11-30: "G4 and G5"); Phase 6 complete. Supersedes every earlier "G4 not passed", "G5 not passed" and "Open" gate note below
The owner accepted both gates after being told what is missing. A pass does not turn any of these into evidence:
- **G4** (docs/09: responsive UI and security negative tests; noncritical issues documented). Basis: CI green on `061b4a3`; local UI and security negative tests; two AI reviews, the second's findings fixed except as recorded. **Accepted open:** the intermittent `adapter-lifecycle` browser failure; the hung-browser cleanup item; no per-network limit (finding 2, owner decision); the third-party page's browser risk (finding 10); no independent human review, and no separate review of the `061b4a3` fixes; the misleading message when the firewall denies execute.
- **G5** (docs/09: public release). Basis: owner-reported public run in a private window on mobile data; repository public and health unpaused (by request); more than three fresh challenges recorded earlier; owner-reported rollback and restore. **Not shown:** the developer has no run ID or export of the public run; **no labeled prerecorded replay has been shown to the developer**; a rollback to older code was not stated; no automatic deployment after the rollback has been observed; the app reserves no judging balance (call caps only); the project summary is drafted (under 600 characters) and not shown as submitted. Submission is Phase 7.

## Judge access, public test, spend check and rollback on `061b4a3` (2026-11-30)
- **Firewall (hosted, by request):** at 20:30Z health said unpaused while execute and compare were denied by Vercel (`403`, `X-Vercel-Mitigated: deny`); cancel reached the app. The owner identified the temporary run-restriction rule as still on. At 20:37Z execute and compare reached the app (requests without a session, with a made-up run ID).
- **Judge access (owner-reported, "All done"):** judge-mode settings, the cap values and the firewall changes are made, and a run worked after the restriction rule was removed. Settings and rules were not read by the developer.
- **Public test (owner-reported, "All done"):** private window on mobile data, as asked. **No run ID or export was supplied**, so the developer has not checked that run and records no score for it.
- **Spend (owner-reported):** the key's spending looks consistent with the recorded runs. No figure was supplied or recorded.
- **Rollback (owner-reported, "Rolled back and then I restored, it works"):** which deployment and commit were rolled back to was not stated, so a return to **older code is not shown**. Whether a later push goes live automatically is not shown.
- **After the restore (hosted, by request, 20:39Z):** web health ok and unpaused, LegacyMart health ok, execute and compare reaching the app, the removed per-network limit text gone from the home page. The repository answers an unauthenticated request as public.
- **A defect seen:** when Vercel itself denies the execute request, the run page says the connection broke and the run may still be executing. Not fixed.
- **At the time of this record** G4 and G5 were not yet marked passed (see above). For G5 (docs/09), the developer has no checked record of the public run, and has seen no labeled prerecorded replay kept as backup.

## G3: PASSED (owner decision 2026-11-30: "count G3 as passed"). Supersedes every earlier "G3 not passed" and "Keep G3 open" below
G3 (docs/09): independent holdout and manual compare, evidence exports, partial states, budgets and cancellation. Basis, all **real hosted execution**, recorded in the "Phase 6, Stage C" and later hosted-run sections:
- **Holdout and manual compare:** completed runs with unseen-input verification on both applications, including `a02cbffb` (30 of 30; 2 of 2 manual) and `9e28f7f3` (30 of 30). Lower scores are recorded too, none left out.
- **Evidence exports:** the owner's exports were rechecked offline with separate evaluators.
- **Partial states:** hosted runs ended `PARTIAL` (`20d1901c`, `f1a00b97`), checked from their exports. The partial screen on the deployment was not separately checked.
- **Budgets and cancellation:** the hosted counters matched the runs checked; cancelled run `9224c09a` returned its unused calls.
- **Limits of this pass:** those runs were on builds `32e8de3` to `d69f993`. The developer has no recorded run on `b3a6176` or `061b4a3`, and `061b4a3` changed the run, export and limit code. G3 does not cover G5, the open P6 tasks or the open intermittent browser failure. It settles the "hosted executing run" release blocker (5) and no other.

## Phase 6, Stage C: hosted runs on build `4c6da68` (2026-11-29, owner-operated). Supersedes "It has never executed on the deployment" and "No real model has run with this change" below
Evidence type: **real hosted execution**. Source: the owner's exported JSON files (outside the repository, both match the export contract) rechecked offline with separate evaluators, and the owner's counter script. LegacyMart rule values and inputs are left out.
- **Context:** the owner confirmed the hotspot and new-URL checks and approved the first run ("Passed, approve run 3"). By request before it: health unpaused, execute and compare reaching the app. The second run was made without a separate approval in chat. Health said unpaused until 16:13:38Z and **paused at 16:14:20Z** (checked by request).
- **Registered application, run `a02cbffb`: `COMPLETE`**, 15:53:31Z to 15:54:33Z. **First completed execution of it on the deployment.** 8 calls, 14,030 tokens; 2 replies `MODEL_TRUNCATED`, both repaired. 24 training submissions (21 distinct, 3 repeats), 2 candidates, 6 counterexamples (all reconfirmed). Frozen model fits 21 of 21; hash recomputes. **30 of 30 valid unseen inputs exact**, none used in training; 2 of 2 manual exact. 51 of 300 possible inputs observed. Offline, the TypeScript later generated from this frozen model reproduced all 56 recorded prices (temporary test, not committed).
- **LegacyMart, run `20d1901c`: `PARTIAL` (`MODEL_TRUNCATED`)**, 15:58:34Z to 15:59:30Z. All 12 calls, 22,274 tokens. **4 replies cut off at their output caps** (Experiment 500 twice, Adversarial 650 twice); 2 were repaired, and the 12th call was one of the 4, so no call was left. The third round's challenge therefore never ran; the run says its frozen model was not challenged, and incomplete inference is `PARTIAL` by design. 3 candidates, 8 counterexamples (all reconfirmed). Frozen model fits 21 of 21; **28 of 30 valid unseen inputs exact (93.3%)**; 2 of 2 manual exact.
- **Threshold adjustment:** no adjustment is recorded in either run, so **it is not shown with a real model**.
- **Counters (owner-run script):** development 46 → **66**, total 66, no judging calls recorded: exactly 8 + 12. Target attempts 134 → 246, exactly 54 + 54 submissions and 4 manual. No active lease; Redis pause flag not set. Above the former development cap of 58, so the approved transfer (development 70, judging 108) was applied (inferred; settings not read). 4 development calls remain under 70: no further development run can be admitted.
- **Pending:** the unpaused deployment's own URL secured. **G3 is not marked passed** (owner decision open).

## Judge-facing polish (2026-11-30, branch `polish/judge-ready`)
**Committed with owner approval to push to `main`: the commit that adds this line.** Push, CI and deployment results are recorded only after they happen.
- **Pushed** (personal remote verified, hooks on): `main` `d69f993` → `b3a6176`. `ci` run 46300787209 and `secret-scan` run 46300787211 succeeded; Vercel reported both deployments complete.
- **Hosted while paused, read-only, 19:34Z** (no session, run or paid call): web health paused before and after, LegacyMart health 200 and its new home text; web home and run pages load; the 12 scripts they name hold none of the 30 server markers; the new introduction, steps, result box, run notes and reload caution are served, and the old warning banner and hand-off sentence are gone. **Not shown:** the new screens operated with a stored or new run on the deployment.

Owner-requested ("Finish Phase 6 first", the Package Calculator note, polish all site text, make the result and next steps obvious, explain the warnings).
- **Result box** at the top of every run: while running, where the result will appear; when finished, the exact-match counts, what they mean, and the next steps with buttons to the rules, test results, code and manual comparison.
- **Run notes:** the earlier banner "N warnings were recorded" with raw codes is replaced. Refused agent replies (such as `NOT_JSON`, `MODEL_TRUNCATED`) and steps taken by code (`BOUNDARY_SEARCH`, `THRESHOLD_ADJUSTED`) are routine notes in plain words, closed by default; real warnings stay in view. No server event, contract or verification behaviour changed.
- **Package Calculator caution** on its card and first in every run's limitations: reload before every calculation. Basis: a few browser submissions to the public page on 2026-11-30, no model call (docs/18): without a reload the same input priced higher each time and a different input was raised too; a reload restored it. Stated as a likely bug, cause not examined, no price recorded. It is not part of any agent prompt.
- **Copy:** landing page (who it is for, three steps, plainer wording, both apps' inputs, limits), run page labels, LegacyMart home page, two limit messages. A developer-only sentence about the hand-off path was removed.
- **Checks on the final code (local, real settings blanked), all passed:** offline frozen install, `lint`, `typecheck`, unit 662/662, integration 255/255, `build`, `verify:client`, `verify:trace` (10), browser 107/107, Playwright 14/14, UI 48 passed and 9 skipped, screenshot run 9/9 into a scratch folder (a selection inspected at desktop, medium and phone widths), `audit --prod`, `secrets:test` 16/16, tree and history clean, strict parity 75/75 including C#, `git diff --check`.
- **One earlier failure, not resolved:** the first full run on this branch failed browser 106/107 in `adapter-lifecycle.test.ts` with the already recorded signature (second submission `BROWSER_CLOSED` after about 4.6 s, shifting the intended failure). This branch changes no browser or server code. The final run passed; **the intermittent failure stays open.** Four UI tests first failed on intentional wording changes (one found a duplicated verdict title, fixed) and one on a variable name reused in a new assertion; expectations were updated and assertions added.
- **Not shown:** anything hosted; a screen reader, other browsers or real devices.

## Review fixes and removal of two limits (2026-11-30, branch `fix/review-findings`)
**Committed with owner approval to push to `main` ("Yes, push"): the commit that adds this line.** Push, CI and deployment results are recorded only after they happen. Before the push the owner reported the Vercel cap values, the firewall rules and the judge-access settings changed ("1-3 all done"; not read by the developer); by request at 20:11Z the web health still said paused.
- **Pushed** (personal remote verified, hooks on): `main` `b3a6176` → `061b4a3`. `ci` run 46305303704 (which runs `test:parity`, C# included) and `secret-scan` run 46305303696 succeeded; Vercel reported both deployments complete. By request at 20:21Z: web health ok and **paused**, LegacyMart health ok. These two lines are not yet committed.
Evidence type: **local with test doubles** and **local build**. No paid or gateway call, hosted request, Redis command to a hosted store, new dependency or setting change.
- **Owner decision:** "Fix recommended but don't add any limit"; judges may call as often as they like, will not be monitored, and may share one network.
- **Fixed (findings of the second review):** 1 (a refused charge, deadline or cancel now ends the registered-application run with its evidence and report); 3 (a block or rate limit is remembered; nothing further is submitted); 4 (same for the LegacyMart boundary search; only inputs that reached the form are counted); 6 (exports hold the challenges; `challenged` refers to the frozen model; a correction by code is named; low-match and no-verification limitations apply); 7 (result box promises only recorded tests); 8 (running and interrupted runs show the application's own limitations); 9 (an abort during launch closes the browser; a hung operation is abandoned after the abort grace).
- **5, by speed, with no new time limit:** the value correction rejects a candidate at the first row it would lose. Worst case of a deliberately poor model on this machine 1,631 ms → 49 ms (timed once each); the synthetic sweep result was unchanged (94 of 100).
- **Removed:** the per-network-address limits (challenges, run creation, 6 runs a day). The per-session creation limit rose from 2 to 100 an hour, the same as the limit shared by everyone. Three test files or cases that covered only the removed limits were removed or replaced.
- **Not done:** 2 (no per-address limit on execute, read, cancel or compare) is left, by the owner's decision. 10: docs/08 now describes the third-party page and its remaining risk; **browser flags are unchanged** (a change is untested on Vercel); no attack was shown.
- **What is given up:** the app has no sign-in, so anyone with the link, not only judges, can run it one run at a time and use up the non-refillable key; the ledger counts calls, not money. The gateway key's own budget is the only money bound, and its enforcement is untested.
- **Unchanged:** per run 12 calls, 40,000 tokens, 100 target attempts, 180 s; one active run; 5 manual comparisons per run; the other per-session and shared hourly or per-minute limits; the environment call caps. **Owner settings, not changed or read by the developer:** the call and target-attempt caps in Vercel and the firewall's per-address request rules still apply.
- **Checks (local, real settings blanked, one run each):** offline frozen install, `lint`, `typecheck`, unit 658/658, integration 259/259 (11 new regression cases in `review-fixes.test.ts`), `build`, `verify:client`, `verify:trace`, browser 107/107, Playwright 14/14, UI 48 passed and 9 skipped, `audit --prod` (no known vulnerabilities), `secrets:test` 16/16, tree and history scans clean, `git diff --check`.
- **One check failed: `test:parity`**, 63 passed and 12 skipped. Both C# suites could not start: Windows Application Control blocked the freshly built test DLL (0x800711C7), as seen once before. Not bypassed or rerun. TypeScript, Python and Java passed. **C# parity is not shown on this machine for this change**; no generator or parity file changed, and CI runs parity on push.
- **Not shown:** anything hosted or with a real model; the browser abort paths with a real Chromium. The intermittent `adapter-lifecycle` failure did not appear in this run and stays open. These fixes have had no separate review.

## Second read-only AI review (2026-11-30, owner-approved "Run the review"; `7ff0e63..b3a6176`)
One fresh-context AI agent without file-editing tools: static reading only (no tests, network or env files). **AI review, not independent human review.** Each finding was then checked by the developer session; 1, 3 and 5 also with a temporary test over invented data (not committed). The reviewer did not review most tests, parity harnesses, schema parity, most UI text, or these records. It did not find an allowlist widening, ownership gap, injection, secret leak, holdout contamination, or a way past the per-run caps. **State at the time of the review is shown below; for what was fixed since, see "Review fixes and removal of two limits" above.** None of it is known to have affected a recorded hosted result, but finding 6 means the registered application's exports omit its challenge records.

| # | Checked severity | Finding | Check |
|---|---|---|---|
| 1 | High | Registered-application loop does not catch a refused target charge (deadline, target cap, cancel): the run ends `INTERNAL` with an empty report after paid calls | Reproduced: the run throws |
| 3 | Medium, matters for a third party | Registered application: a block or rate limit during a challenge is forgotten, and verification opens a new session (against docs/08) | Reproduced: 30 further submissions after a block; ended `PARTIAL` with another code |
| 4 | Medium | LegacyMart: a refusal met by the boundary search is hidden by an earlier stop reason; a not-attempted input is counted as submitted | Code |
| 2 | Medium (reviewer: High) | No per-address limit before the shared execute, read, cancel and compare limits. With the firewall's 240 per minute per address, **one** address can exhaust only compare (150); execute, cancel and reads need several | Code and firewall settings |
| 6 | Medium | Registered application results: `challenged` is true for an unchallenged code-corrected model, whose statement omits the correction; export `challenges` is empty; low-match and no-verification limitations are missing | Code |
| 5 | Low to medium | The correction search ignores the deadline: 1.6 s for a deliberately poor model on this machine, up to 13 times a run | Timed once |
| 7 | Low | New result box promises tested misses even with no verification | Code |
| 8 | Low | Running or interrupted registered-application runs show the LegacyMart limitation | Code |
| 9 | Low | Registered browser: an abort during launch is not rechecked, and no abort grace bounds a hung page | Code |
| 10 | Unverified risk | On Vercel the third-party page runs with the serverless browser's `--no-sandbox` and `--disable-web-security`; request routing is the guard, and WebRTC/WebTransport are not blocked. docs/08 still describes an owned target | Launch arguments confirmed; no exploit shown |

## Phase 6 task state (2026-11-30)
| Task | State | Evidence and what is missing |
|---|---|---|
| P6.0 remove diagnostic routes and variables | **Met** | No tracked file under a removed route; all 9 removed routes answered 404 on the current deployment (`b3a6176`, 19:37Z, health paused). The owner confirmed in Vercel that `SPIKE_TOKEN`, `OWNER_RUN_*` and `TARGET_DIAGNOSTICS` are gone and that Preview does not hold the model key or Redis settings (owner-reported, "Both confirmed"; not read by the developer) |
| P6.0b paid execution only behind atomic accounting | **Met** | Offline tests, owner-run real-Redis verification (ledger scripts unchanged since), and hosted counters matching the runs checked, including a refund after cancellation and a full charge after an interruption |
| P6.1 negative security, limits, CI, critical/high fixes; G4 | **Met** (G4, owner decision) | CI green on pushed commits, `061b4a3` included; hosted paused checks 30/30 on `32e8de3`; firewall rules checked from two networks (since changed by the owner); a second AI review and its fixes. Accepted open: no independent human review, and the `061b4a3` fixes had no separate review; the intermittent browser failure and the hung-browser cleanup stay open |
| P6.2 public workflow, three challenges, scorecard, redeploy/rollback; G5 | **Met** (G5, owner decision) | More than three fresh challenges run and recorded, none selected. Counters survived the redeployments between runs (28 → 40 → 46 → 66 → 88, never reset). Since 2026-11-30: rollback and restore, and the public workflow in a private window (both owner-reported; limits in "Judge access, public test, spend check and rollback"). Gaps: see "G4 and G5: PASSED" |
| P6.3 reconcile spend, switch to judging, verify public | **Met** | Spend consistent and judging active (owner-reported); live health unpaused, run routes reachable and repository public (by request); commit `061b4a3`; limitations recorded |

## Hosted run `9e28f7f3` on `d69f993` (2026-11-29, owner-operated; LegacyMart): `COMPLETE`, 30 of 30. Supersedes "no run has" and "No real model or hosted run" below
Evidence type: **real hosted execution**; source: the owner's export (outside the repository, matches the contract, link redacted, no cost value) rechecked offline with a separate evaluator, and the owner's counter script. Rule values and inputs are left out.
- **Context:** by request before it, health unpaused and execute and compare reaching the app; the owner confirmed the hotspot and new-URL checks and approved the run ("Passed, approve run"). Health **paused** at 18:52:47Z (checked by request).
- **Run:** 18:47:10Z to 18:48:17Z; 12 of 12 calls, 23,499 tokens. One Experiment reply was cut off at the **new** cap of 900 and was repaired: **truncation is reduced, not eliminated.** Accepted Hypothesis (1,229) and Experiment and Adversarial replies (674 to 698) exceeded the old caps. 3 rounds, 4 candidates (one made by code), 15 counterexamples (all reconfirmed). 44 training submissions: 41 distinct, 3 repeats, **2 made by the boundary search**.
- **Correction used:** code moved **1 threshold** (35 of 41 → 41 of 41 training rows). **No rate, surcharge or cap value was changed: value correction is still not shown with a real model.** The frozen model was not challenged afterwards, and says so.
- **Verification:** 30 planned, 30 valid, **30 exact**; none used in training, all submitted after it. Manual: 2 of 2 exact on other inputs.
- **What the search contributed** (offline, on this run's own verification inputs, so an after-the-fact comparison): the last agent model matches 28 of 30; code correction without the 2 search inputs also 28; with them 30.
- **Counters:** development and total **88**, no judging calls recorded; 76 + this run's 12 (76 being 66 plus run `f1a00b97`'s 10). Development target attempts 381 = 240 + 67 + 74. Manual attempts 6 → 9; this export holds 2, so **one manual attempt is not in any export received**. No active lease; Redis pause flag not set.
- **All hosted LegacyMart discovery runs so far, each a different build and challenge, none selected:** 26 of 30 (`COMPLETE`, low match), 28 of 30 (`PARTIAL`), 23 of 30 (`PARTIAL`, low match), 30 of 30 (`COMPLETE`); plus one cancelled. **One 30 of 30 run is not a success rate.**
- **Unpaused deployment's own URL:** the owner reports it is secured (not checked by request).
- **Pending:** G3 not marked passed.

## Hosted run `f1a00b97` on `6f8c562` (2026-11-29, owner-operated; LegacyMart): `PARTIAL` (`MODEL_TRUNCATED`), low match
Evidence type: **real hosted execution**; source: the owner's export (outside the repository). Rule values and inputs are left out. The checks before and during the unpaused window were not reported; health said paused at 18:14:11Z and 18:27:33Z. Shared counters not checked after it. The owner also reports that the Generated code tab worked on the registered application's stored run (owner-reported; no run executed for it).
- 18:08:49Z to 18:09:55Z; 10 calls, 21,203 tokens. Three Experiment and Adversarial replies used 719 to 735 output tokens, **above their old caps, with no cut-off**. **Both third-round Hypothesis replies were cut off at 1200**, leaving no agent proposal that round.
- 3 candidates (the third made by code, threshold adjustment: 26 → 30 of 34), 13 counterexamples. Frozen model missed 4 of 34 training rows. **Verification 23 of 30 exact (76.7%).** No manual comparison.
- **Cause, from the run's own observations:** (1) every training miss is one category below an amount boundary, consistent with a discount cap no agent proposed, a smaller rate having been chosen to suit the rows the cap limits; (2) the amount boundary was never pinned (training left a wide gap), and verification inputs inside it missed. 3 holdout misses fit the first, 4 the second.

## Boundary search and value correction (2026-11-29, branch `fix/legacymart-evidence`)
**Committed with owner approval to push to `main`: the commit that adds this line.** Push, CI and deployment results are recorded only after they happen.
- **Pushed** (personal remote verified, hooks on): `main` `6f8c562` → `d69f993`. `ci` run 46295689152 and `secret-scan` run 46295689145 succeeded; Vercel reported both deployments complete.
- **Hosted while paused, read-only, 18:41Z** (no session, run or paid call): web health paused before and after, LegacyMart health 200; LegacyMart home, web home and web run pages load; the 12 scripts named by the web pages hold none of the 30 server markers, include the new code label and no longer hold the old one. The boundary search and value correction are server code: **these checks do not exercise them, and no run has**.
Owner-requested ("I want it fixed correctly"); first rule language only. Feature work after the freeze. Designed from `f1a00b97`'s observations; no LegacyMart source, hidden setting or value from any run is in code, prompts or tests.
- **Boundary search (docs/05, previously unbuilt):** code submits real inputs until each amount threshold is pinned between neighbouring amounts; at most 12, charged and stored as training, holdout reserve untouched, no model call. Warning `BOUNDARY_SEARCH`.
- **Value correction:** code may also change rates, surcharges and the cap of rules the agents wrote, only if every matched row stays matched and at least two more match. Adds no rule. Labelled as code's own.
- **Hypothesis reply cap 1200 → 2400** (docs/13). Not shown with a real model.
- **Synthetic sweep** (100 random hidden settings; the agent model has a wrong boundary, wrong weekend rate and, where there is a cap, none): exact on all 4,000 inputs in **0** cases with the previous threshold-only adjustment, **0** with values and thresholds without search, **94** with search; at most 7 search inputs. The mistake shape was chosen to match the observed failure; this does not measure what any model proposes.
- **Offline replay** of `f1a00b97`'s training rows (temporary test, not committed; no search possible without the target): last agent model 26 → 34 of 34 training, a cap found. Its holdout, **already seen**, would be 26 of 30, the 4 remaining at the unpinned boundary. **Not a new result: the run stays 23 of 30.**
- **Checks (local, real settings blanked), all passed:** offline frozen install, `lint`, `typecheck`, unit 650/650, integration 255/255, `build`, `verify:client`, `verify:trace` (10), `test:e2e` (browser 107/107; Playwright 14/14; UI 48 passed, 9 skipped), `audit --prod`, `secrets:test` 16/16, tree and history clean, strict `test:parity` 75/75 **including C#** (408,000 and 263,844 comparisons per language), `git diff --check`. A first `lint` run failed with 4 errors in the new code, fixed. Old-cap values in three tests were updated, and one "never fits" test was given a model that value changes cannot repair.
- **Limits:** a rule or condition no agent proposes is not found; the search reads one boundary per condition and only where prices can show it; not applied to the general rule language beyond threshold adjustment. No real model or hosted run. No independent review.

## Source generation for the registered application and reply caps (2026-11-29, branch `fix/quote-codegen`)
**Committed with owner approval to push this branch only, so that CI checks it before `main`: the commit that adds this line.** CI results are recorded only after they happen; `main` is unchanged.
- **Branch push of `941923b`** (personal remote verified, pre-push history scan clean). `secret-scan` run 46285830654 and `ci` run 46285830598 **succeeded** on that commit (Ubuntu 24.04). Its strict `test:parity` step, with no skip allowance, passed, as did `test:e2e`, `build`, `verify:client`, `verify:trace` and `audit`. **This supersedes "CI on Linux is the pending check" below: parity including C# is shown in CI; the Windows block applies only to the local machine.** Vercel reported both branch deployments complete (previews; not opened; the code forces previews paused, their variables not checked).
- **Pushed to `main`** (owner-approved; supersedes "`main` is unchanged" above; hooks on): `4c6da68` → `6f8c562`. `ci` run 46286957103 and `secret-scan` run 46286957079 succeeded; Vercel reported both deployments complete.
- **Hosted while paused, read-only, 17:19Z** (no session, run or paid call): web health paused before and after, LegacyMart health 200; LegacyMart home, web home and web run pages load; the 12 scripts named by the web pages hold none of the 30 server markers, include the general-language generator and the new screen text, and no longer hold the "not available yet" text. **Not shown:** the Generated code tab operated on the deployment, or the raised reply caps with a real model.
Owner-requested ("why are we not producing the source code in case of PricingCalculator, we need to do that. Fix it"), and the cause of `20d1901c` ending `PARTIAL`.
- **Source generation** for the general rule language in all four languages, with the same tab and ZIP (docs/18). The LegacyMart generator and its output are unchanged.
- **Reply caps:** Experiment 500 → **900**, Adversarial 650 → **1100** (docs/13). Two tests that recorded limits of the old caps now assert the sizes fit. **Not shown to stop truncation with a real model.** Why replies ran long is not known.
- **Checks (local; real Redis and model settings blanked):** `lint`, `typecheck`, unit 642/642, integration 254/254, `build`, `verify:client`, `verify:trace` (10), `test:e2e` (browser 107/107; Playwright 14/14; UI 48 passed, 9 skipped, including the new tab for the registered application), `audit --prod`, `secrets:test` 16/16, tree and history clean, `git diff --check` clean (offline frozen install passed in an earlier pass; dependencies unchanged). A first `lint` run failed on the test-harness refactor (2 errors), fixed with a type-only change.
- **Parity, with one environmental failure.** A full run with this generator code and C# harness passed C# for both languages (LegacyMart 408,000 of 408,000; general 263,844 comparisons over 63 synthetic models and 3 domains, 0 mismatches), with deliberate faults detected and invalid inputs rejected; its one failure was a wrong expectation in a new corpus test, since corrected. **The latest full run could not execute C#:** Windows refused the freshly built test assembly ("An Application Control policy has blocked this file", 0x800711C7). Not bypassed, not changed, not rerun. TypeScript, Python and Java passed in it with 0 mismatches. **A complete local all-green parity run does not exist; CI on Linux is the pending check.** The generator files did not change after the passing C# run.
- **Interruptions:** two parity runs were cut off when the working session ended; neither is counted.

## Threshold adjustment by code (2026-11-29, branch `fix/threshold-adjustment`)
**Committed with owner approval to commit and push to `main`: the commit that adds this line.** Push, CI and deployment results are recorded only after they happen.
- **Pushed** (personal remote verified, hooks on): `main` fast-forwarded `32e8de3` → `4c6da68`. `ci` run 46277805060 and `secret-scan` run 46277805065 succeeded; Vercel reported both deployments complete.
- **Hosted while paused, read-only, 15:28Z** (no session, run or paid call): web health paused, LegacyMart health 200, both home pages load; the 12 scripts named by the home and run pages hold none of the 30 server markers and include the new code label, so the new web build is served. A first pass failed the label check because the check asked for a wrong page address (404); rerun with the real route. **Not shown:** any hosted execution of this build, or the adjustment with a real model.
Owner-requested ("Fix and make sure that both LegacyMart and Package calculator work properly"), ending the feature freeze for this change. **All hosted evidence in this file is for builds without it.**
- **Change (docs/05):** before freezing, if the best candidate misses a training row, code moves number thresholds, only when no matched row is lost and more are matched, using training rows only; holdout is chosen afterwards. Both rule languages. A separate candidate, labelled as code's (warning, badge, statement or limitation), not challenged afterwards. No contract, ledger, Lua, prompt, limit or dependency change.
- **Offline replay of the owner's exports** (training rows only; temporary test, not committed): run `52046859` one move, 28 → 29 of 29 training. Its earlier holdout rows would have matched 30 of 30, but **they had already been seen, so this is not a new result: the run stays 26 of 30**. Run `a2964f5d`: frozen model already fitted 25 of 25, unchanged.
- **Checks:** offline frozen install, `lint`, `typecheck`, unit 625/625, integration 254/254, strict parity 49/49 (408,000 of 408,000 per language), `build`, `verify:client`, `verify:trace` (10), `test:e2e` (browser 107/107; Playwright 14/14; UI 48 passed, 9 skipped); audit and secret checks as reported with the commit.
- **Limits:** cannot repair a wrong rate, amount, condition or missing rule; the training rows may allow other thresholds. No real model has run with this change. No independent review.
- **Package Calculator:** shown with a real model only locally (interrupted run `a2964f5d`) and queued, refused and cancelled while paused on the deployment. **It has never executed on the deployment.**

## Phase 6, Stage C: hosted cancellation of an executing run (2026-11-29, owner-operated; run `9224c09a`). Supersedes "cancellation of an executing run" under "Not shown" below
Evidence type: **real hosted execution**; source: the owner's exported JSON (outside the repository, matches the export contract; link redacted, no cost value), rechecked offline.
- **Result:** `CANCELLED`, cancel requested, 14:59:42Z to 15:00:21Z. **6 calls** recorded (6,101 input, 1,574 output, 7,675 total tokens); 5 accepted (one a repair), 1 `MODEL_TRUNCATED`.
- **Evidence kept:** 17 training submissions (14 distinct, 3 repeats, no disagreement), 1 candidate, 1 challenge, 4 counterexamples (all reconfirmed). No frozen model, no verification, no manual comparison. **No submission after the end** (last one about 3 s before it).
- **Pre-run:** an earlier start was refused with `RATE_LIMIT` (no run, no call). The limit that refused it is not established. The owner answered "done" after the run; the hotspot and new-deployment-URL checks were not separately reported. By request before the run: health unpaused, execute and compare reaching the app from the allowed network.
- **Unpaused deployment's own URL:** the owner reports it is secured (not checked by request).
- **Shared counters (owner-run script, owner-supplied output):** development 40 → **46** of 58, total 46 of 178, no judging calls recorded: the run was charged its **6 used calls and the other 6 of the envelope were returned**. Target attempts 117 → 134, exactly the 17 submissions. No active lease; Redis pause flag not set. 12 development calls remain.
- **Re-pause:** health said unpaused up to 15:01:48Z and **paused at 15:02:09Z** (checked by request).

## Phase 6, Stage C: first hosted executing run (2026-11-29, owner-operated; run `52046859`). Supersedes "any hosted executing run" under "Not shown" below
Evidence type: **real hosted execution** against LegacyMart. Source: the owner's exported JSON (outside the repository, matches the export contract) and the owner's read-only counter script. Discovered rule values and inputs are left out here because they approximate the hidden settings.
- **Context:** the owner reported the "Passed" pre-run checks, then ran it and re-paused; web health said paused at 14:49:01Z (checked by request). Build `32e8de3` and Instant Discovery are as planned in the checklist; the export records neither. The checklist's checks **during** the unpaused window (network access, hotspot refusal, new deployment URL asking for login, a separate per-run approval in chat) were not reported before the run.
- **Result:** `COMPLETE`, mode `ui`, about 60 s (14:42:56Z to 14:43:56Z). Aliases `claude-haiku` and `claude-sonnet-5-5`. **12 of 12 calls**; 15,711 input, 5,797 output, 21,508 total tokens; cost unknown by design. 3 replies were `MODEL_TRUNCATED` (experiment twice, adversarial once), each using up a call; 2 repair calls followed.
- **Inference:** 32 training submissions (29 distinct, 3 repeats, no disagreement); 3 rounds, 3 candidates (13/29, 21/29, 28/29 on all final training inputs); 3 challenges, 20 fresh probes, 5 counterexamples (all reconfirmed), 2 revisions. The frozen model **still missed one training observation** at freeze, with no round left, and the result says so.
- **Verification:** 30 planned, 30 valid, none missing, **26 exact (86.7%)**, marked low match. Offline recheck with a separate evaluator: same 4 misses, all at one amount, the same amount as the training miss, consistent with one threshold set slightly wrong (not confirmed against hidden settings). No holdout input was used in training; all came after training. Absolute error: mean 574 cents over all 30, maximum 4,308.
- **Manual comparisons:** 2 of 2 exact, on inputs not used in training or holdout. **Export:** downloaded; challenge link redacted; no cost value.
- **Counters (owner-run script):** development 28 → **40** of 58, total 40 of 178, no judging calls recorded; target attempts 53 → 117 (62 run submissions plus 2 manual); no active lease; Redis pause flag not set. 18 development calls remain.
- **Not shown:** cancellation of an executing run or a partial state on the deployment; a custom blind challenge; generated code from this run; the registered application executing on Vercel. **G3 is not marked passed.** After the run the owner confirmed that the unpaused deployment's own URL is secured, answering whether it requires login or was deleted (owner-reported; not checked by request, and which of the two was not stated).

## Phase 6, Stage C: push and hosted paused checks (2026-11-29, owner-approved). Supersedes "not pushed or deployed" and "`main` stays at `7bf3fb1`" below
- **Pre-merge gate on `32e8de3`** (local, real Redis and model settings blanked): offline frozen install, `lint`, `typecheck`, unit 614/614, integration 249/249, strict parity 49/49 (408,000 of 408,000 per language), `build`, `verify:client`, `verify:trace`, `test:e2e` (browser 107/107; Playwright 14/14; UI 48 passed, 9 skipped), `audit --prod`, `secrets:test` 16/16, tree and history clean. The first build failed: one `build-diagnostics.json` in each app's ignored `.next` folder was zero-filled (probably an interrupted earlier build; not confirmed). After moving both folders aside it passed with no code change. The multi-target code has **not** had an independent review.
- **Push:** personal remote verified, hooks on; `main` fast-forwarded `7bf3fb1` → `32e8de3`. `ci` run 46271485312 and `secret-scan` run 46271485265 succeeded; Vercel reported both deployments complete.
- **`g3-paused.mjs`, run once, 14:20Z: 30/30** (hosted while paused, from the allowed network): health, removed routes, session cookie, origin and input refusals, hand-off page present, idempotent create, ownership on all six routes, execute and compare refused with the run unchanged, cancel, export without the link token.
- **Extra checks, all passed:** both landing pages and the hand-off page load; the hand-off page names the RuleZero origin; the 11 scripts named by the web landing page hold none of the 30 server markers; the new build is served; health still paused. A registered-application run was queued (a near-miss address was refused), execute and compare refused, no call or target attempt, then cancelled; its export names the application and three fields.
- **Headers seen on those three pages:** HSTS, `nosniff`, `no-referrer`, and a CSP limited to `frame-ancestors 'none'; base-uri 'self'; object-src 'none'` (no script or connection restriction).
- **Not shown:** any hosted executing run; the browser on Vercel against either target in this build; the popup hand-off completed by a person (only the page was checked); shared counters after these checks (owner's read-only script pending).

## Real model on the registered application (2026-11-29, owner-run, local app; run `a2964f5d`). Supersedes "any real model on this application" under "Not shown" below
**Ended `PARTIAL` (`INTERRUPTED`), not a completed run.** Evidence type: real model and real independently hosted application, local app. **Not hosted evidence; G3 not passed.** The owner reports a power outage during the run. Source: the owner's exported JSON (kept outside the repository), rechecked offline with a separate evaluator, no model or target call.

- **Timing and volume:** created 13:35:16Z, last submission 101 s later; marked ended at 13:48:06Z. 7 model calls recorded, round 2, 52 submissions, none failed. Token totals are not recorded. No full report was stored, so the export has no per-call records, rankings, challenge or revision lists.
- **Revision:** the first candidate fitted 11 of 14; three counterexamples (all three reconfirmed). The second, with different rule operators, fitted 25 of 25 and was frozen. Its hash recomputes, and it matches all 28 training rows (25 distinct inputs, 3 repeats, no disagreement).
- **Verification:** **24 of 24 exact** on distinct inputs, none used in training, all submitted after training. Above the minimum of 20; **fewer than the 30-input holdout size**, because the run was cut off. 49 of 300 possible inputs were observed in all, so this does not prove the model equals the application.
- **Export gaps:** for this rule language, an interrupted run's top-level `verification` is `null` (the summary is in `run.verification`), and challenge probes are labelled `experiment`. Not changed.
- **Shared counters (owner-run read-only script against real Redis, owner-supplied output):** development calls 28 of 58, total 28 of 178, no judging calls recorded; 53 target attempts (52 stored observations; the extra one is presumably the attempt in flight when the run stopped). No active lease; the Redis pause flag is not set (the hosted pause is checked separately through health). 28 is consistent with the earlier 16 plus this run's **full 12-call envelope**, as designed. The run's own record shows 7 used calls; the script printed them as `null` and misplaced the number because of its own parsing bug. 30 development calls remain, enough for two more full envelopes. Call counts do not show affordability: balance and key expiry are still the owner's private check.

## Phase 6, Stage C: firewall checks (2026-11-29, hosted while paused, nonpaid)
The owner published three rules: a web execute/compare restriction to the owner's addresses, and per-address limits of 240 (web) and 600 (LegacyMart) API requests per 60 s.
- **Allowed network:** both health checks 200 (web paused); execute and compare reach the app. First 429 near request 221 on web (earlier probes counted) and 601 on LegacyMart; web recovered after 65 s. Capitalised `/API/` paths are limited too; pages outside `/api/` load.
- **Other network (owner-run on a hotspot, owner-supplied output):** health 200 paused; **all 9 spellings of execute and compare refused by the firewall** (403, `deny`, not answered by the app). Vercel routes these paths case-insensitively, so capitalised spellings matter.
- **Not tested:** IPv6; whether older deployment URLs require login.

## Multi-target support (2026-11-29, branch `feature/multi-target`; **local only: not committed to `main`, pushed or deployed**)
**Committed on the branch with owner approval: the commit that adds this line.**
Owner-approved supplementary requirement (decisions: MIT browser-only applications; one proven end to end first; caps unchanged, with any transfer from judging only in steps of 12, at most 24, at least 96 judging calls kept; every paid run approved separately). `main` stays at `7bf3fb1`.

- **One application:** Package Calculator by DevThompsxn (MIT, hosted by its author, not endorsed). **Only one**: no second or third is confirmed. See docs/18.
- **Built:** general rule language and five new contract files (existing LegacyMart shapes unchanged; `any-input` and `any-model` allow either); a separate run loop that reuses the agent session, ledger, repair limits and attempt budget; a browser adapter with a fresh page per submission; API create, execute, compare and export by the exact registered address; screens in the application's inputs and currency. No Discovery agent for it. No code generation for it. No ledger or run Lua changed.
- **Evidence, real application, scripted model:** compatibility probe (49 submissions; counts only): no request on submit, same price after reload, **state carries over between submissions without a reload**, and a base-plus-per-unit formula does not fit. Adapter 14/14. Headless loop 47 submissions, 0 failed, 30 valid holdout, 0 matched (the scripted guess was deliberately naive). Once through the UI: run, tabs, one manual comparison and a 390 px layout audit. About 170 submissions in all went to the author's page (approximate count). The real-app tests were temporary and are not committed; **no test in the repository contacts the application**.
- **Disclosure:** the probe and screenshots showed the developer session the application's behavior and prices. None is in prompts, code or tests; the grammar's need for conditions and percentages was informed by the probe (docs/18).
- **Gate on the branch:** frozen install, `lint`, `typecheck`, unit 614/614, integration 249/249, strict `test:parity` 49/49 (408,000 of 408,000 per language), `build`, `verify:client`, `verify:trace` (10), `test:e2e` (browser 107/107; Playwright 14/14; UI 48 passed, 9 skipped), `audit --prod`, `secrets:test` 16/16, tree (331 files) and history clean, `git diff --check` clean. After it: a one-word heading change and this record and docs/18.
- **Found and fixed before the gate:** junk compare bodies answered 404 instead of 400 once inputs were widened; probes were not linked to agent decisions; a disclosure was missing from results; wrong coverage rows; the target-name guard rejected two new comments (it now also bans this application's names).
- **Not shown:** any real model on this application; anything hosted; Chromium on Vercel against it. Not reviewed independently. README and landing wording are not otherwise updated. G3 and G5 are **not passed**.

## Phase 6, Stage B: offline fixes (2026-11-29, Windows 11; **local only; not pushed or deployed**)
**Committed with owner approval: the commit that adds this line. Not pushed.**
Evidence here is **local build** and **local with test doubles** (emulated Redis, scripted model, real local Chromium and LegacyMart). No paid, gateway, hosted-app, Vercel/Upstash connector or real-Redis request was made; no deployed variable was read or changed. No dependency was added; the lockfile and contracts are unchanged. **G3 and G5 are not passed.**

### Stage A (read-only)
A self-review plus one **fresh-context AI review** by a read-only subagent (not independent human verification). Public execution was judged unsafe. Critical C1: one anonymous visitor could use up the judging allowance (no per-address limit). High H1-H2: shared request limits that one source could exhaust to lock everyone out; H3: floods against Redis and LegacyMart; H4: old deployment URLs keep old variables, so an environment pause does not stop an earlier unpaused build (from documentation; hosted settings unchecked). Medium: unbounded browser close, Redis pause invisible to health, no selected repeats, reply caps, unexplained `BROWSER_CLOSED`, key expiry about 29 December against a judging window of several weeks. Low: two tabs can pass the per-session read limit, no full script policy, no connector permission rules. The removed owner-run, spike and diagnostic routes are absent from the source tree; deployments and variables were not checked. HEAD `7ff0e63` equalled remote `main`, with both checks and both deployment statuses successful.

### Owner decisions
D1-D8 accepted ("Yes, start Stage B"). Then a **correction to D2** (the existing rate script cannot count only admitted runs) was put to the owner, who chose a new read-only script; and the exact D8 permission change was shown and approved. D9-D13 are open (firewall, paid runs, interruption evidence, backup recording, caps and cost mode).

### Built
- **C1:** per-address limits on the hosted deployment only, from Vercel's address headers, stored as an expiring keyed hash, IPv6 as its /64: 10 challenges and 10 creates per hour, 6 **admitted** runs per UTC day. One new script, `RATE_AVAILABLE_SCRIPT`, only reads a counter before admission; the existing `RATE_SCRIPT` counts after it. The one global lease makes a double pass unlikely, not impossible. **No existing ledger or run script changed.** The new script is proven on the emulation only.
- **H1-H2:** shared limits raised: create 100 per hour, both shared challenge limits 150, reads 3,000, execute and cancel 300, compare 150 per minute. Per-session limits unchanged. **Not enough alone:** one address using many sessions can still reach a shared limit. The firewall flood limit (D9) is still needed, and on the web project it should be below 300 per minute so that one address cannot fill execute or cancel.
- **H3:** health is cached 5 s per instance, so health requests cannot spend one command each. Other floods stay **open** until firewall rules exist. **H4:** open; settings and procedure in Stage C.
- **M2:** health reports the Redis pause flag as paused (one `GET` replaces `PING`).
- **M1:** a browser close is waited for at most 5 s, and an aborted operation is given up 2 s after the close. Playwright gives no process handle for a launched browser, so a hung one is **left behind, not killed**. Shown with a stub only.
- **M3:** up to 3 selected repeats after the first batch (docs/05): real, charged, stored as `REPEAT`, scored once per input; Evidence and the timeline label them. "Training observations" now includes them.
- **M4:** prompts only. Hypothesis: one candidate, short rule IDs, at most 3 evidence IDs, normally no limitation (40 characters). Adversarial is asked for 8 inputs, not 10. Caps, parsing and repairs unchanged. **No real model has run these prompts: earlier live evidence applies to older ones.** The unexplained output tokens stay unexplained.
- **L3:** `.claude/settings.json` gained 20 deny and 24 ask rules for the connectors installed here; none removed. The denied tools then disappeared from the session. The connector IDs are visible in the repository once pushed.
- **Popup:** the paused hosted-check script now expects `/editor/handoff` to answer 200, so it needs LegacyMart's `RULEZERO_PUBLIC_ORIGIN` (owner action, D7). From the code, one execution makes about 8 creates that count toward the 10-per-address hourly limit, so a second execution from one address within the hour would be refused.

### Offline gate
Frozen install, `lint`, `typecheck`, unit 598/598, integration 239/239, strict `test:parity` 49/49 (`RZ_PARITY_ALLOW_MISSING` unset; C#, TypeScript, Python and Java each 408,000 of 408,000, 0 mismatches; .NET SDK 8.0.428, TypeScript 6.0.3 on Node 26.13.1, Python 3.15.2, javac 17.0.21.1), `build`, `verify:client` (30 markers, none), `verify:trace` (10 routes), `test:e2e` (browser 107/107; Playwright 14/14; UI 47 passed, 9 screenshot tests skipped by design), `audit --prod` clean, `secrets:test` 16/16, tree and history clean, `git diff --check` clean. After a last one-line change to a UI message, `lint`, `typecheck`, unit, `build`, `verify:client`, `verify:trace` and `test:e2e` were run again with the same results.
- **First runs that failed:** 14 unit and integration tests after the repeats and new limits (13 expected counts or call positions that 3 more submissions shifted; 1 expected the old limit of 20), then 2 UI tests (training observations 5, now 8). Expectations were updated; no assertion was removed and nothing was retried to get green. Lint found 7 errors in new code, fixed.
- The screenshot tests were also run into a scratch folder (9/9, then the medium workspace again after the Evidence change); a selection was inspected at 1440, 1024 and 390 px. Keyboard use, copy, downloads and the ZIP rest on the automated UI tests. Not done: screen reader, other browsers, real devices. **Branch coverage not measured.** Python 3.10 not run.
- The intermittent `adapter-lifecycle.test.ts` failure did not occur in these runs, which does not resolve it.

### Still open
Release blockers: firewall flood limits for both projects; a verified execution restriction and protected deployment URLs (H4); hosted executing-run evidence (G3); private reconciliation; T12, T13 and T15. A caller with several addresses (two or three suffice for 10-13 runs) can still use up the judging allowance. **Any push to `main` redeploys both production apps.**

## Phase 5B close-out (2026-11-29, owner-requested). Supersedes "CI failed", "not complete" and "Pending" below
- **Owner approval:** "Both pushes": the test fix, then, only if CI and the live checks passed, this records-only update.
- **Fix pushed:** `f09ccb6..7d646d9`, after `secrets:test` 16/16, clean tree and history scans, the remote check and the pre-push hook.
- **GitHub on `7d646d9`:** `secret-scan` run 46251737728 and `ci` run 46251737735 succeeded. Every `ci` step succeeded, none skipped: install, `lint`, `typecheck`, unit, integration, `test:parity` (18 s), `build`, `verify:client`, `verify:trace`, Chromium install, `test:e2e` (265 s), `audit --prod`. Step results only were read, so **CI's test counts and toolchain versions are not recorded**; the counts and versions below are local. The parity step fails if a toolchain is missing.
- **Deployments:** both Vercel commit statuses report success.
- **Hosted while paused** (GET only; no cookie, credential or page script; no session, challenge, run, paid or model request): 16/16 general checks, including web health `200` paused, target `200` and the 30 markers in 13 referenced assets; 9/9 checks that the served landing page and run-page scripts hold the Phase 5B content.
- **Not shown hosted:** the Generated code tab was **not operated** on the deployment. It needs a finished run, and none can be made while runs are paused. Its behaviour rests on local and CI **test doubles**. This is no hosted execution evidence: **G3 is not passed**.
- **Completion gate:** met on that evidence, with the limits under "Phase 5B" (parity covers 102 synthetic models; Python 3.10 not run; one TypeScript version locally; accessibility checked automatically in Chromium only; the ZIP not opened in a desktop archive tool).
- **Still open:** the intermittent `adapter-lifecycle.test.ts` failure and the one hung browser cleanup (green runs do not resolve them); the pop-up needs LegacyMart's `RULEZERO_PUBLIC_ORIGIN` (owner-reported unset; not read or changed); all listed release blockers.
- The push of these records starts one more `ci` run and deployment of unchanged code; its result is not recorded here.
- `RUNS_PAUSED` was not changed. Phase 6 has not been started.

## Push of Phase 5B (2026-11-29, owner-approved "Yes, push it"). **CI failed; Phase 5B not complete.** Supersedes "not pushed" and "Pending" below
- `ef5e17d..f09ccb6`, after `secrets:test` 16/16, clean tree and history scans, the remote check and the pre-push hook.
- **GitHub:** `secret-scan` run 46249666187 succeeded. **`ci` run 46249666202 failed at `test:e2e`.** Succeeded before it: install, `lint`, `typecheck`, unit, integration, **`test:parity` (34 s)**, `build`, `verify:client`, `verify:trace`, Chromium install. `audit --prod` was skipped.
- **Parity on Linux:** the step passed, and it fails when any toolchain is missing, so all four languages were compiled or run there. Only step results were read, so CI's versions and counts are not recorded.
- **Failing test (from the log the owner supplied afterwards; supersedes the next item):** one UI test, `generated-code.spec.ts` "a kept result generates while live runs are paused" (46 passed, 1 failed, 9 skipped). Its store comparison found one key **gone**, `rate:gateway`, and none added.
- **Cause: a fault in that new test, not in the product.** It compared all key names (`keys('*')`) before and after. The ledger gives `rate:gateway` a 60 s lifetime, and the emulated stores of one test process share data, so a key could expire between the two reads. **Reproduced locally:** a temporary copy that waited 61 s failed the same way (5 keys gone, all rate keys; none added).
- **Fix, test only (committed with owner approval by the commit that adds this line; not pushed):** both no-server-work tests now count every script run through the handlers' store runner, which all app store access uses (so an overwrite also shows), require model calls and API requests unchanged, and require no **new** key under the test's own prefix. Controls: the count is above zero after the run and rises when the evidence export is read. A temporary copy with the 61 s wait passed; planted faults failed it (an overwrite: count 160 to 161; a new key written without a script: reported). Temporary copies removed. No application code changed, and nothing was retried or skipped.
- **Local gate with the fix:** frozen offline install, `lint`, `typecheck`, unit 586/586, integration 226/226, parity 49/49, `build`, `verify:client`, `verify:trace`, `test:e2e` (browser 107/107; Playwright 14/14; UI 47 passed, 9 skipped), `audit --prod`, `secrets:test` 16/16, tree and history clean, `git diff --check` clean. Linux has not run it.
- *Before the log was supplied:* **Which test failed was not known.** The public API gives only exit code 1; the log needs sign-in and was not read. The step ran 317 s against 209 s in the last green run, so that it reached the UI tests, the last part, is an **inference**. No cause is claimed, and nothing was changed or retried.
- **Deployments:** both Vercel commit statuses report success. **The deployment is therefore live although `ci` is red.**
- **Hosted while paused (GET only; no page script):** 16/16 as for Phase 5, including the 30 markers in 13 referenced assets; the landing page carries the new copy, and 11 scripts referenced by the run page contain the Generated code view's strings and the four filenames. The tab was **not** operated on the deployment.

## Phase 5B: deterministic multi-language source generation (2026-11-29, Windows 11; **local only; not pushed or deployed**)
**Committed with owner approval: the commit that adds this line. Not pushed.** Where this section says "uncommitted", it describes the state during the work.
Owner-requested extension. **Phase 5 itself was already closed** on `ef5e17d` (below): the `verify:client` fix was committed, pushed and green in Linux CI before this work began; its close-out records are among the uncommitted changes. Evidence in this section is **local**. UI evidence uses **local test doubles** (real API handlers, emulated Redis, scripted model, real Chromium and LegacyMart). No paid, gateway, hosted or Redis request was made; no variable was read or changed; `RUNS_PAUSED` was not touched. No package was added and the lockfile is unchanged. Phase 6 has not been started.

**Owner-approved installs on this machine** ("I install both"): `winget install Microsoft.DotNet.SDK.8` (8.0.428) and `winget install EclipseAdoptium.Temurin.17.JDK` (17.0.21.1), run without agreement-accepting flags; both exited 0. Python 3.15.2 and Node 26.13.1 were already present. They are development tools only.

### Built
- `apps/web/src/client/codegen/`: one typed interface, four emitters, identity check, highlighter, a small stored-entry ZIP writer, bundle README and model selection. Design and arithmetic: docs/05 "Portable source generation". Security: docs/08. UI: docs/07.
- The canonical form moved to `src/shared/contract/canonical.ts` so that browser and server share one identity; the server still hashes it with `node:crypto`, the browser with Web Crypto. Hash values are unchanged (tested on all 102 models).
- Generated code tab; landing page names the Generate step; the export button's file saving moved to `client/download.ts` without changing what it saves.
- No new endpoint, Redis schema or script, storage, agent or model adapter; API, contracts, DSL, LegacyMart and security headers unchanged. `verify:client` and `verify:trace` are unchanged and pass.

### Cross-language parity (`pnpm test:parity`, strict, 49/49; docs/09)
102 synthetic models (22 hand-written, 80 random, seed 20261129), each on all 4,000 valid inputs. All five operators, every category value, 0-4 conditions, 8 discounts, 4 surcharges, caps null/0/100%, exact half cents, the largest numerator and the largest reachable price (450,000 cents).

| | Generator | Compiled and run with | Reference comparisons | Exact | Mismatches | Invalid-input probes rejected | Deliberate faults detected |
|---|---|---|---|---|---|---|---|
| C# | yes | .NET SDK 8.0.428, `net8.0`, C# 12, warnings as errors | 408,000 | 408,000 | 0 | 12/12 | 4/4 |
| TypeScript | yes | TypeScript 6.0.3, ES2020, strict; Node 26.13.1 | 408,000 | 408,000 | 0 | 23/23 | 4/4 |
| Python | yes | Python 3.15.2, `-I -W error` | 408,000 | 408,000 | 0 | 24/24 | 4/4 |
| Java | yes | javac 17.0.21.1, `--release 17 -Xlint:all -Werror` | 408,000 | 408,000 | 0 | 10/10 | 4/4 |

- C# and Java files also compile unchanged and alone. For the batch build only the C# namespace line is rewritten and a Java package line added. The ZIP opens with Python's `zipfile` (checksums verified) and holds the exact files. 21 further cases show that the reference schema refuses what the probes use, where JSON can express it.
- Invalid-input counts differ because typed signatures make some cases impossible to write (C# and Java).
- Without a JDK the strict run **failed** ("needs a Java toolchain") before Java was installed; `RZ_PARITY_ALLOW_MISSING=1` reported it as a skipped, pending test.
- **No translation mismatch was found.** Problems found and fixed on the way were in the tests: a stack overflow in a corpus check, lower-case C# aliases refused under warnings-as-errors, and the Windows clipboard's CRLF line ends in a copy assertion (downloads are compared byte for byte).
- **Limits:** parity covers these models, not every possible one. Python 3.10, the stated minimum, was **not** run (3.15.2 only); only TypeScript 6.0.3 was used (the earlier "TypeScript 5 or later" label was removed as untested). The output-limit branch cannot be reached by any valid model and input, so running does not exercise it. No individual downloaded file is compiled or run by the product.

### UI tests and visual inspection (local test doubles)
11 new tests in `e2e/ui/generated-code.spec.ts`: the frozen model in four languages compared exactly with the generator's output for the run's exported model; copy; single and ZIP downloads (parsed, exact content, no run ID or target address); **no request, model call or new store key** while switching, copying and downloading; paused; copy and download failures; low match; running; no model; explicit unverified candidate; hash mismatch; unreadable export; keyboard, focus and reduced motion; layout audit of all four languages at 390, 720, 1024, 1440 and 512 CSS px. The tab was added to the existing every-view audit and screenshot tests.
Screenshots at 1440, 1024 and 390 px (scratchpad, not committed) were reviewed. **Found and fixed:** the source sat below a long explanation, far down on a phone; it now follows the model and verdict, with "What has and has not been checked" after it. No page overflow or clipping was seen; code scrolls inside its box. Left as is: the file's header comment fills the viewer's first screen, and long lines need sideways scrolling on a phone. Not done: screen reader, other browsers, real devices, opening the ZIP in a desktop archive tool.

### Local gate (final code)
Frozen offline install, `lint`, `typecheck`, unit 586/586, integration 226/226, `test:parity` 49/49, `build`, `verify:client` (16 files, 30 markers, none), `verify:trace`, `test:e2e` (browser 107/107; Playwright 14/14; UI 47 passed, 9 screenshot tests skipped by design), `audit --prod` clean, `secrets:test` 16/16, tree (306 files) and history clean, `git diff --check` clean. After it only records changed. `secrets:staged` runs at the commit.

### Pending
- **CI has not run on this code.** `ci.yml` now runs `pnpm test:parity` with the runner image's .NET 8 SDK, JDK 17 and Python 3; that the image provides them as expected is **not yet shown**.
- The tab states that the project's parity tests cover all four generators. That is shown locally; treat CI as required before relying on it on the deployment, which Vercel builds whether or not `ci` passes.
- Not checked on any deployment. After an approved push: `ci`, `secret-scan`, both deployments and approved unpaid hosted checks.
- The intermittent `adapter-lifecycle.test.ts` failure stays open; it did not occur in these runs, which does not resolve it. All release blockers listed below stand, **G3 is not passed**, and generating code does nothing to satisfy it.

## Phase 5 close-out (2026-11-29, owner-requested). Supersedes "not pushed", "not closed" and "CI red" below
- **Second push, owner-approved ("Yes, push it"):** `30674d9..ef5e17d`, after `secrets:test` 16/16, clean tree and history scans, the remote check and the pre-push hook.
- **GitHub on `ef5e17d`:** `secret-scan` run 46213288055 and `ci` run 46213288062 succeeded. Every `ci` step succeeded, none skipped: install, `lint`, `typecheck`, unit, integration, `build`, `verify:client`, `verify:trace`, Chromium install, `test:e2e`, `audit --prod`. This is the **first Linux result for the Phase 5 code**. Step results only were read, not logs, so CI test counts are not recorded.
- **Deployments:** both Vercel commit statuses report success.
- **Hosted while paused:** the same GET-only checks on the new deployment passed 16/16, including the 30 markers (with the approved exception) in 13 referenced assets. Web health `200` paused; target `200`.
- **G4 UI: passed.** UI behaviour rests on local and CI **test doubles** (emulated Redis, scripted model, real Chromium and LegacyMart). The hosted evidence covers served pages, headers and files only. It is not a hosted run, does not pass G3 and does not allow release.
- **Carried forward:** the intermittent `adapter-lifecycle.test.ts` failure (one green CI run does not resolve it) and the one hung browser cleanup. Not checked hosted: anything that needs page script (session, health banner, entry flows, run view, comparison, export), responsive layout, the pop-up. Not done at all: screen reader, Firefox, WebKit, real devices.
- **Owner setting:** the pop-up needs LegacyMart's `RULEZERO_PUBLIC_ORIGIN` set to the web production origin. It is owner-reported unset and was not read or changed; manual copy and paste works without it as far as tested locally.
- No paid, gateway, execute or comparison request was made, nothing created a session or challenge, and no variable was read or changed. `RUNS_PAUSED` stays true. Phase 6 has not been started.

## First push of Phase 5 (2026-11-29, owner-requested). CI failed; fixed above
- **Before the push, local, on `30674d9`:** frozen offline install, `lint`, `typecheck`, `build`, `verify:client`, `verify:trace`, unit 531/531, integration 226/226, browser 107/107, Playwright 14/14, UI 36 passed and 9 skipped, `audit --prod` clean, `secrets:test` 16/16, tree (285 files) and history clean, only the three env examples tracked. Remote verified against the allowlist. Pushed `45015c3..30674d9` with the pre-push hook on.
- **GitHub:** `secret-scan` run 46212230400 succeeded. **`ci` run 46212230048 failed** at `verify:client`. Install through `build` passed on Linux; `verify:trace`, the Chromium install, `test:e2e` and `audit` were **skipped**, so Phase 5 has **no Linux test result**. The CI log needs sign-in and was not read.
- **Deployments:** both Vercel commit statuses report success.
- **Hosted while paused** (GET only; no cookie, credential or page script; no session, challenge, run, execute or comparison): 15 of 16 passed. Health: web `200` paused, target `200`. `/` answers `200` with the three security headers, the new content, a link to the configured target editor and a no-store cache header. `/run/<unused id>` renders with the headers, a malformed ID gives the not-available view, an unknown path gives `404`. 13 referenced assets load and include the new client. **Failed:** one of them contains the marker `playwright`; the other 29 markers are absent. Only referenced files were scanned.
- **Cause of that match:** Next's `process` shim, in a framework chunk, carries a build path, `/ROOT/node_modules/.pnpm/next@16.4.6_…/node_modules/next/dist/compiled/process/`. The pnpm folder name lists Next's peers, among them `@playwright+test@1.63.0`. It is a folder name, not Playwright code; the tool and its version are already public in the repository. On Windows pnpm shortens the folder name (same hash) before that part, so the local check could not see it.
- **That CI failed on this same match is an inference** from the Linux build on Vercel; the CI log was not read.
- **Fix (owner-approved, "Yes, add it"; it narrows a security check):** before matching, `verify:client` drops only a `next@…` store folder name that sits between `/ROOT/node_modules/.pnpm/` and `/node_modules/next/`. The marker list is unchanged. The script also takes an optional folder, used only by its new tests (`client-bundle-check.test.ts`, 9): the shim is accepted; `playwright` is still flagged elsewhere in the same file, in another package's folder, when the Next folder leads into another package, outside a build path, inside the `next` package and in a path split by a quote; another marker beside the shim, a source map and a missing client still fail.
- **Local gate with the fix** (before its commit; afterwards only these records changed): the same commands as before the push all passed: unit 540/540, integration 226/226, browser 107/107, Playwright 14/14, UI 36 passed and 9 skipped, `audit --prod` clean, `secrets:test` 16/16, tree (286 files) and history clean. A local Windows build does not contain the long folder name, so for that the evidence is the new tests and the next item.
- **The files deployed from `30674d9`, rechecked with the new rule** (GET only, applied in memory): 16/16 passed; 13 referenced assets hold none of the 30 markers.
- **Committed with owner approval by the commit that adds this line; not pushed.** Still needed: approval to push (redeploys both apps), then a green `ci`. Its Linux tests have never run on this code.
- **Not checked hosted:** anything that needs page script (session, health banner, entry flows, run view, comparison, export), responsive layout, the pop-up. LegacyMart's `RULEZERO_PUBLIC_ORIGIN` was not read or changed.

## Phase 5: frontend (2026-11-29, Windows 11; the build record, made before the push)
**Committed locally with owner approval: the commit that adds this line. Not pushed.** The gate below ran on the committed code; after it only these records changed.
The owner approved the checkpoint A plan and approvals A1-A5 ("Approve all"). No dependency was added; the lockfile, `contracts/`, LegacyMart's code, API behaviour, server infrastructure, Redis scripts and security headers are unchanged, so the real-Redis result still applies. No paid, gateway, hosted or Redis request was made, nothing was downloaded, no variable was read or changed. Phase 6 has not been started.

**Evidence labels.** Everything below is **local**. "Local test doubles" means: the real API handlers over **emulated Redis** with a **scripted model**, real local Chromium and the real built LegacyMart, in front of the built web app. It is not evidence about a real model, Upstash, Vercel or any hosted run. **No executing run is shown on the deployment: G3 is not passed.** While production is paused (`RUNS_PAUSED=true`), judges cannot run a live discovery.

### Screens and flows
- `/`: explanation, the three ways in (Instant Discovery; Custom Blind Challenge with the pop-up and a manual fallback; the less prominent paste form), service status, workflow and agents, scope and documented limits, data handling, recent run IDs, repository link (public: an anonymous request answered 200 on 2026-11-29).
- `/run/[id]`: top bar, stage rail, metrics, Overview, Evidence, Models, Verification and Compare, the activity trace (side column; collapsible at 768-1199 px; a tab below 768 px), cancel dialog, export. Loading, error and not-found views.

### API integration
- One typed client (`apps/web/src/client/api/`) validates every reply with the contract schemas and keeps a refusal, a lost reply and a malformed reply apart.
- A launch store outside React holds, in memory only, the link, an unanswered create with its idempotency key and each held execute. Only a click starts anything. Health is checked before every start and comparison.
- One poller per run: 2 s while active, events after the cursor, ordered and de-duplicated by `seq`, no overlap, backoff, longer waits on `RATE_LIMIT`, slower when hidden or queued, stop at a terminal state. The export is read once and kept in memory; a download is a new request saved under the server's filename.
- Browser storage holds recent run IDs with times, and the time of an unanswered create. No link, token or key.
- Only the validated `TARGET_PUBLIC_ORIGIN` goes to the browser, from a page rendered per request. No new variable.

### Code changes outside the new UI
- Browser-safe schemas moved to `src/shared/contract/` (wire, experiment input, rule model, observation, events, snapshot, export, and the verification schema and thresholds); the old paths re-export them. An ESLint rule bars client and shared code from server and Node imports.
- New `verify:client` (30 server markers over all served files), added to CI after `build`; shown to fail on planted markers.
- UI tests: `playwright.ui.config.ts` and `e2e/ui/`, added to `test:e2e`. **Deviation from approval A3:** instead of `--conditions=react-server`, the config uses a Node resolve hook that maps `server-only` to the existing test stub; it cannot reach a server process. `built-target.ts` gained an optional hand-off origin.
- **Owner-approved change to a security test** ("Narrow exception"): in `e2e/target.spec.ts`, `discountCapBps` is allowed in the **web** client only. It is a LegacyMart setting name and also a public field of `rule-model.schema.json`, which the UI must name to check and show a model. It carries no value, stays forbidden in LegacyMart's client files, and the test now requires it to be a contract property. The other 13 strings stay forbidden in both apps.
- One test was added to `e2e/foundation.spec.ts` for the unconfigured production build (shows unavailable, starts nothing).

### Gate (final code)
| Command | Result |
|---|---|
| `install --frozen-lockfile --offline` | pass (offline, so nothing could be downloaded) |
| `lint`, `typecheck`, `build` | pass; `/` and `/run/[id]` dynamic |
| `test:unit` | 531/531 |
| `test:integration` | 226/226 |
| `verify:trace` | 10/10 API routes |
| `verify:client` | pass: 16 served files, none of 30 markers |
| `test:e2e` | third full run on final code passed: browser 107/107; Playwright 14/14; UI 36 passed, 9 screenshot tests skipped by design. **The first two full runs on final code failed**, see below |
| `audit --prod` | no known vulnerabilities |
| `secrets:test` | 16/16 |
| `secrets:tree`, `secrets:history`, `git diff --check` | clean (tree, history and diff check rerun after these records) |

### Open: intermittent failure in `api-http.test.ts` (recurrence of the Phase 4 one; more frequent)
- Symptom: `UND_ERR_CONNECT_TIMEOUT` from the test's own client to its own local server (`attempted addresses: ::1, 127.0.0.1`, 10 s); in the first test of the file. No behaviour assertion failed. In one run the output also held `UND_ERR_SOCKET`.
- Counts in this session: an earlier full gate passed 107/107. On the final code: full `test:e2e` failed 2 of 3 times (106/107 each); the `browser` project alone failed 1 of 3 (106/107); the file alone passed 13 of 13.
- Because the chain stops at the first failure, the two Playwright parts did not run in the failed full runs.
- **Cause not established.** The failures were seen only when the browser files ran in parallel. No leftover process from this session was running; 960 sockets were in TIME_WAIT when checked, which is not shown to be related. It was also seen in Phase 4, before this code. The test and `apps/web/tests/browser/` were not changed. It was **not** reproduced on the pre-Phase 5 commit in this session. It can fail CI on a push.

#### Cause found and fixed (2026-11-29, after commit `6e86751`; local only; committed with owner approval by the commit that adds this line, **not pushed**). Supersedes "Cause not established" above
- **Cause:** the test servers use `listen(0, 'localhost')`, which on this machine binds only `::1`, while a client tries `::1` and then `127.0.0.1`. Node 26.13.1 gives each address but the last **500 ms** (`autoSelectFamilyAttemptTimeout`). When the test process stalled longer during a connection, Node abandoned `::1`, `127.0.0.1` was refused, and `fetch` reported `UND_ERR_CONNECT_TIMEOUT`. Its "10000ms" text is misleading: the failure came after under a second.
- **Evidence:** a traced real failure (the API server listening on `::1` only; a 570 ms stall; 1 ms later the `::1` attempt abandoned, then `127.0.0.1` refused). An isolated script reproduced the same codes 5 of 5 times with a forced 700 ms stall; a 400 ms stall passed, and so did 700 ms with a longer limit (3 of 3) or a server on `127.0.0.1` (once). Inside the test runner the forced stall failed without the fix and passed with it (once each; temporary probe, removed). What causes the natural stalls was not isolated.
- **Fix, test processes only:** `test-support/local-network.ts` sets that limit to 5 s; it is a setup file of the Vitest `browser` project and is imported by `playwright.ui.config.ts`. A refused address still fails at once. No application code, test file or assertion changed.
- **Counts for the `browser` project** (full, traced and browser-only runs): before the fix, on the committed code, 4 of 10 runs failed this way. With the fix, 25 runs had **no** such failure and no abandoned connection attempt was traced in the 23 traced ones. The last two were full `test:e2e` runs and both passed (browser 107/107; Playwright 14/14; UI 36 passed, 9 skipped). `lint`, `typecheck`, `build`, unit 531/531 and integration 226/226 pass.
- **Not shown:** behaviour on Linux CI. The deployed apps do not load this setting and were not changed.

#### Open: a second, separate intermittent failure (found while verifying the fix)
- `adapter-lifecycle.test.ts`, "a whole session with serverless process flags": 2 of the 25 runs with the fix (106/107 each). In the one run where the codes were captured: the second submission `BROWSER_CLOSED` after 4.8 s, and the next failing submission was the intended one, reported as `TARGET_CALCULATION_FAILED`. The other submissions succeeded.
- It is the real browser adapter with `--single-process --no-zygote` in **local** Chromium. Why the submission ended as `BROWSER_CLOSED` is **not established**. The network setting is not expected to reach it (Playwright drives Chromium over a pipe, and Chromium makes its own page connections); it was not seen in the 10 runs before the fix, which is too few to compare.
- The test calls the adapter directly. In a run, the experiment runner retries a `BROWSER_CLOSED` submission once; whether serverless Chromium on Vercel behaves this way is not known. Nothing was changed for it. It can still fail CI, and it should be reviewed before judging.

#### Investigation of the second failure (2026-11-29, local only, owner-requested; **root cause of the failure not established**)
The investigation itself changed no source or test file: its temporary diagnostics were removed and the instrumented test restored. The owner then approved the failure diagnostics described in the last item.
- **Established:** with local Playwright Chromium on Windows, `--single-process` makes the browser process crash **while closing**, exit code 2147483651 (`0x80000003`, a Windows breakpoint exception): 31 of 58 parsed processes with `--single-process --no-zygote`, 14 of 30 with `--single-process` alone, 0 of 30 with `--no-zygote` alone and 0 of 30 with neither. Every one of these exits followed a requested close, and those rounds' results were correct. This alone does not explain the failure.
- **Not reproduced:** the mid-session `BROWSER_CLOSED`. A copy of the sequence ran 560 times with the flags and never differed from the expected result (60 alone, 420 beside the suite, 80 with 12 or 24 busy threads on 12 logical processors); the real test, instrumented, passed in 16 further suite runs. It failed in 2 of the 25 runs above and in none of the 7 and 16 later full-suite runs of this investigation.
- **So it is not known** whether the browser process died during that submission. An inference only: the same single-process instability, already seen locally in Phase 2 (hostile page) and, as a likely but unproven cause, in the Phase 0 hosted failure.
- **A further symptom, once** in the 7 runs that had the diagnostic beside the suite: in `adapter-security.test.ts` (serverless flags, hostile page) the cleanup hook exceeded 10 s while awaiting `session.close()`. `PlaywrightBrowser` awaits `browser.close()` with no time limit of its own. Whether that call is what hung was not isolated.
- **Why it matters beyond tests:** `@sparticuz/chromium` supplies these flags on Vercel. From the code, a disconnected browser is replaced on the next operation, and the experiment runner retries a `BROWSER_CLOSED` submission once; form inspection and a manual comparison are not retried, so there one such failure would end the run or use up a comparison. None of this is shown hosted (G3).
- **Open.** Both tests can still fail locally or in CI (Linux not tried). Removing the flag or retrying inside the test is not proposed: the first is unverified on Vercel and the second would hide the behaviour.
- **Diagnostics added (owner-approved; test file only, same inputs and assertions):** when an assertion of the lifecycle test fails, its message now lists each submission's code, duration, browsers launched and pages open; after a `BROWSER_CLOSED` it also says whether that browser is still connected 500 ms later. The wait happens only after that code. A temporary copy that closed the browser during submission 2 printed this report and was removed. It showed that a browser being closed can still read as connected immediately after the failed submission, so only the later reading is useful. A page-only loss was not forced, so reading "still connected" that way is unproven. The real file passed 15/15, then the `browser` project 107/107 once; `lint` and `typecheck` pass. This does not fix the failure, and the cleanup-hook symptom has no new diagnostics.

### Behaviour verified through the UI (local test doubles)
Instant, pop-up and paste entry; session; one create and one execute under a double click, concurrent calls, in-app navigation and reload; identical resend with the same key after a lost reply; refused create keeps the challenge; paused, unavailable and `NOT_READY` start nothing and nothing is retried; busy and rate limits; wrong origin, wrong window and wrong shape messages ignored (and a right one then accepted); blocked and closed pop-up; link checks; reload without gaps or a second execute; broken execute; cancel (keep, requested, cancelled, export of a cancelled run); interrupted; unusable challenge; partial with warnings; low match; unavailable and foreign run; comparison success, target failure (one used, no price, no retry), busy, lost reply, last of quota and paused; export success, failure and retry; polling stops at the end; no link in storage, URL, console or export, and sent in the create request only. Evidence filters, rules, counterexamples, verification and metrics are checked on a scripted run.

**React Strict Mode (one-off, not committed):** a temporary development server ran from a copy of the web source with no env files (Next reads such files even when it does not apply them, so the app folder was not used). Three session requests where two are expected show that effects ran twice; with a double click, navigation and a reload there was exactly one challenge, one create and one execute. The copy and the temporary changes were removed.

### Screenshot findings and fixes
Local test-double screenshots at 1440, 1024 and 390 px, kept in the session scratchpad and not committed.
Fixed: an empty color block in the metrics grid (all widths); the paste fallback broke its sentence apart; a finished run said "highest training fit so far"; counterexample flags sat in an off-screen column at 1024 px (now with the phase; the row ID stays in view while a table scrolls); the phone header, rail and metrics were too tall (compacted; a three-column rail then split "Experiment", so it has two); a run with no hypothesis reported only "no counterexample"; a mean error showed raw cents beside dollars; loose line spacing in wrapped phone metrics. Found by tests: the cancel dialog focused the **destructive** button (fixed). Found by the development server: a smooth-scroll warning (fixed).
Left as is: on a phone the tabs start well below the first screen; wide tables scroll inside their region; later captures were reviewed on a selection of views.

### Accessibility and responsive checks
Automated, in local Chromium: keyboard-only start, cancel, tabs, compare and export; visible focus on the checked control; reduced motion; at 390x844, 1024x768, 1440x900, 720x450 and 512x384 (the last two reproduce 200% zoom by layout width; browser zoom itself was not driven): no page overflow or clipping, no text under 11 px, no checked target under 44 px (buttons, tabs, fields, summaries, filters, checkbox rows; inline text links not measured) and text contrast of at least 4.5:1 on solid backgrounds. A planted-defect test shows the audit can fail. **Not done:** screen reader, Firefox, WebKit, real touch devices, a full WCAG audit.

### Design deviations from docs/07 (and mismatches with docs/06)
- As resolved by the owner: no Replay status or API fallback mode; no budget or allowance ("Not published"); three entry paths, sample target as a link to LegacyMart's editor; documented limits during a run, effective ones from the export; no behavioral diff.
- **Discovered UI fields and types are not shown:** neither events nor the export contain the UI snapshot or mapping. Only the recorded Discovery summary is shown.
- No Tailwind, Lucide or shadcn/ui (A1): plain CSS with the docs/07 tokens and hand-written SVG icons; system font. At 1200 px and wider the left navigation is the vertical tab list. Evidence is two tables, training and independent. `COMPLETE` has neutral styling.
- docs/06: the health row of its table omits `paused` (its Phase 4 note and the code have it); it lets a refreshed run view execute a queued run, where the UI requires a click, as docs/17 says.

### Limitations
- A reload loses the link and the held request; after a lost create reply the run ID cannot be recovered.
- A comparison made on this page has no time or duration in Evidence; one that **failed** after the export was read appears under Compare, and under Evidence only after a reload.
- After a hand-off message is accepted the listener is removed: a second link needs the window to be opened again.
- One open viewer fits the read limit; several tabs can exceed it.
- `verify:client` looks for markers; it does not prove that nothing else could leak.
- Not checked on Vercel: the two new pages, their server rendering, and what a closed or reloaded tab does to a held execute.
- The README still says there is no dashboard; it was not edited in this phase.

### Production settings and blockers
- No new variable. The web pages now also read the existing `TARGET_PUBLIC_ORIGIN`. The pop-up needs LegacyMart's `RULEZERO_PUBLIC_ORIGIN` set to the web production origin; it is owner-reported unset, was not changed, and needs an owner decision. Until then judges have the manual copy-and-paste way. Keep `RUNS_PAUSED=true`.
- **Open release blockers; the UI resolves none:** hosted executing-run evidence (G3); no rate limit on LegacyMart's public routes; Redis quota exhaustion and no per-IP limit; gateway cost reconciliation; independent security verification; G2 reply-limit concerns and repeated-result nondeterminism (open before judging); the remaining Phase 6 tasks.

### G4 UI: **PASSED on local evidence only**, with one documented open issue
Basis (docs/09): the UI is responsive and the security negative tests pass; every command passed on the final code, `test:e2e` on its third full run; the intermittent test failure above is documented and unresolved. It is treated as noncritical because it is a connection timeout in a test's own client with no failed behaviour assertion; the owner may judge otherwise. This is **not** a hosted result, does not pass G3 and does not allow release.

## Phase 3 close-out push (supplied by the owner from the previous session)
Results supplied by the owner at the start of the Phase 4 session; not re-checked in it, apart from local `main` being at `3f1d2d2`, clean and level with its `origin/main` tracking ref at its start. This supersedes the "not pushed" note about the Phase 3 close-out.
- `3f1d2d2` was pushed. `ci` run 46133885824 and `secret-scan` run 46133885628 succeeded.
- Both deployments completed. Web health 200 paused; target health 200.
- Without a token, `/api/owner-run` and the web diagnostic routes returned 404.
- Disabling the owner-run entry point is recorded as the owner's report only.
- Owner-reported at the start of Phase 4: `RUNS_PAUSED=true` is kept; `OWNER_RUN_ID`, `OWNER_RUN_TOKEN` and `SPIKE_TOKEN` are removed; target diagnostics are disabled. Not verified: no variable was read.

## Phase 4 close-out (2026-11-29)
The owner asked to complete the phase, test as needed and push all changes without further check-ins, so that the next phase can follow. This approved the commit, the push (which redeploys both apps) and the checks around it. It did **not** approve a paid call, unpausing or a pause exception, and none was made. **G3 stays not passed**; closing the phase carries its missing evidence forward and does not satisfy it. Phase 5 has not been started.

**Final local gate** (code identical to the deployed `2335332`; only these records differ): frozen install (offline), `lint`, `typecheck`, `build`, `verify:trace` 10/10; unit 457/457; integration 226/226; browser 107/107; Playwright 13/13; `audit --prod` no known vulnerabilities; `secrets:test` 16/16; `secrets:tree` clean, 229 files; `secrets:history` clean; `git diff --check` clean.
- **The first `test:e2e` of this gate failed:** 106/107, `api-http.test.ts`, `UND_ERR_CONNECT_TIMEOUT` connecting to the test's own `localhost` server (10 s); no assertion about behaviour failed. With no change, that file then passed 5 of 5 times (10/10 tests) and the full `test:e2e` passed. The cause is **not established** (a transient local connection problem is likely); the test was not changed. Treat it as a possible intermittent failure.

**Carried forward.** Release blockers: a hosted executing run (admission through the route, Chromium launch, duration, progress, cancellation, reconciliation, target charging, freeze, holdout, successful compare, real model replies); rate limits on LegacyMart's public routes; Redis quota exhaustion and no per-IP limit. Open before judging: selected-repeat nondeterminism detection; the G2 reply-limit concerns. Not done: API fallback, branch coverage, gateway cost reconciliation, popup check on the deployment, evidence of separate instances, reading Vercel build logs, independent code review.

## Phase 4 checkpoint C (2026-11-28): hosted verification plan. Approved; step 1 done
The owner approved the plan and step 1 ("Approve, start step 1"). That approval covered only step 1 (local work). Commit, push (which deploys), and the hosted requests each need their own approval. `RUNS_PAUSED` stays `true` throughout; no pause exception, no paid or gateway request. If any step fails or differs from the expectation, stop: no retry, reset or deletion. **Nothing hosted has been run.**

### Step 5: hosted checks FAILED at H3 (owner-approved, "Run hosted checks"; supersedes "not run" below)
Run once by the automated session, 2026-11-28T19:02:27Z-19:02:33Z, against both production addresses; script identical to `0d19687`. No rerun and no further production request since.
- PASS H1 (web `200` paused, target `200`) and H2 (4 removed web routes and 5 removed target routes `404`).
- **FAIL H3: `POST /api/session` answered `500`.** H4-H12 did not run. No model or target calculation; no execute or compare was sent. By the code and the reproduction the route fails while loading, so no Redis write is expected (not read back).
- **Reproduced offline:** a temporary scratchpad copy of `verify-serverless-trace.mjs`, rebuilt from each route's traced files only, fails for `api/session`, `challenges`, `runs`, `runs/[id]`, `events`, `cancel` and `export` with `Cannot find module ... playwright-core/browsers.json`.
- **Cause (from code and reproduction; production logs not read, so the hosted error text is unconfirmed):** these routes import `http/production.ts`, which imports the browser adapter, and `browser/launch.ts` imports `playwright-core` when the module loads. `next.config.ts` adds its run-time files only to execute and compare. Same failure kind as in Phase 0.
- **Why it was missed:** `verify:trace` covered only the two browser routes; local, CI and browser tests run with the full `node_modules`.
- **Effect now:** in the deployment, the run API apart from execute and compare is presumably unusable. Health works and runs stay paused.
- **Proposed (needs approval):** load `playwright-core` only inside the launch function, so routes that start no browser never load it; extend `verify:trace` to load every API route's built module from its traced files, shown to fail before the fix. Then the full gate; commit, push and another hosted run each need approval.

### Step 5, second hosted run: PASSED 30/30 (owner-approved, "Run hosted checks"). Supersedes "not yet rerun" below
Run once by the automated session, 2026-11-28T19:17:50Z-19:18:15Z (UTC), against both production addresses on `2335332`, `RUNS_PAUSED=true`; script and contracts identical to that commit.
- H1-H12 all passed (30/30): health; 9 removed routes `404`; session cookie attributes; origin, content and no-session refusals; random challenge on the exact target origin and popup page absent; refused creates; five parallel same-key creates gave one run, then `409` and `429 BUSY`; queued snapshot and events contract-valid, link redacted, cost `null`; the same `404` on six routes for another session, no session and an unknown run; two executes `503 NOT_READY` with the run unchanged; compare `503`, early export `409`; repeated cancel; cancelled-run export contract-valid; queue slot freed.
- So on this deployment the run API routes load and answer, including the execute and compare functions **on their paused refusal paths only**.
- By the script: two cancelled runs, their keys and rate counters (all with expiry) and one stateless challenge link. No model call or target calculation.
- **Step 6, owner-reported ("They match"):** production `budget` and `fence` still equal the baseline: `calls_total` 16, `calls_development` 16, `cost_total` 0, `cost_development` 0, no `targets_*` field, fence 3. No value was read by the automated session. The checkpoint C plan is complete.
- **Still not shown on Vercel:** any executing run, so admission through the route, Chromium launch, held duration, progress polling, cancellation during work, reconciliation, target charging, freeze, holdout, successful compare and real model behaviour; separate instances; the popup. **G3 is not passed.**

### Packaging fix pushed and deployed (2026-11-29). Supersedes "Not pushed or deployed" below
- Owner approved ("Approve push") and then confirmed ("All three match"): web Production `RUNS_PAUSED=true`, production `budget` and `fence` equal to the expected values above, LegacyMart `RULEZERO_PUBLIC_ORIGIN` unset. Owner-reported.
- Pre-push (session): only push URL is the personal repository; remote `main` was `0d19687`; hooks active; web health `200` paused (again straight before the push), target `200`. Pushed `0d19687..2335332`; pre-push history scan clean.
- GitHub (public API): `ci` run 46180033517 (includes the new all-route `verify:trace`) and `secret-scan` run 46180033532 **succeeded**; both Vercel commit statuses "Deployment has completed". Afterwards web health `200` paused, target `200`.
- Vercel build logs not read. **Whether the seven routes now answer on Vercel is not yet shown:** the hosted checks have not been rerun and need new approval.

### Packaging fix (2026-11-29, local only; owner-approved, "Yes, fix locally"). Supersedes "Proposed" above
**Committed locally with owner approval ("Yes, commit"): the commit that adds this line. Not pushed or deployed; the deployed apps still have the defect.** Earlier push, deployment and hosted-check notes in this commit were first written here after `0d19687`.
- `browser/launch.ts` now imports `playwright-core` inside `launchBrowser`; no other value import of it exists in the web source. No `next.config.ts`, Lua or API change.
- `verify:trace` now covers **every built API route** (discovered, 10 today): from each route's traced files only, it loads the entry and then the route's own code through Next's `routeModule.ensureUserland()`, with no inherited environment; it fails if that method is missing. Execute and compare keep the browser package and archive checks, now requiring the named `chromium` export that `launch.ts` reads.
- A first version that only required the entry file **passed the broken build** (Next loads route code lazily), so it was not accepted. The final check, run on the unfixed build, failed exactly the 7 affected routes, each naming `browsers.json`; health, execute and compare passed. On the fixed build: 10/10.
- A temporary scratchpad script took the lazy import out of the built execute route and launched **local** Chromium through it. This does not exercise `@sparticuz/chromium` on Vercel.
- Gate: frozen install (offline), `lint`, `typecheck`, `build`, `verify:trace` 10/10; unit 457/457; integration 226/226; browser 107/107; Playwright 13/13; `audit --prod` no known vulnerabilities; `secrets:test` 16/16; `secrets:tree` clean, 229 files; `secrets:history` clean; `git diff --check` clean.
- **Limits:** loading a route's code from traced files does not show that it answers on Vercel. Only a new hosted run can.

### Steps 3 and 4: pushed and deployed (2026-11-28). Supersedes "not pushed or deployed" below
- Owner approved ("Approve push"), then confirmed ("All three match"): web Production `RUNS_PAUSED=true`; production `budget` and `fence` baseline equal to the expected values above; LegacyMart `RULEZERO_PUBLIC_ORIGIN` unset. Owner-reported; no setting or value was read by the automated session.
- Before the push, checked by the session: the only push URL is the personal repository; remote `main` was `3f1d2d2`; hooks active; web health `200` paused and target health `200`, both again straight before the push (web).
- Pushed `0d19687` (`3f1d2d2..0d19687`) with hooks; the pre-push history scan was clean.
- GitHub (public API): `ci` run 46177221344 and `secret-scan` run 46177221275 **succeeded**. Commit statuses: both Vercel deployments "Deployment has completed". Afterwards web health `200` `{"status":"ok","paused":true}`, target health `200`.
- **Not checked:** Vercel build logs and which deployment the production addresses serve. The Vercel connector refused the team scope (403) and no further access was granted. Health looks the same before and after, so it does not show the new version; the hosted checks would.
- **Hosted checks (step 5): not run, awaiting owner approval.** G3 is not passed.

### Step 2: STOPPED during review, nothing staged or committed
Owner approved review and commit ("Approve review, commit"). The review found a defect, so nothing was staged.
- **Defect (release-blocking until fixed):** `apps/web/src/server/infrastructure/redis/run-ledger.ts`, `admissionCall().read`: the reply pattern is `/^OK:([1-9]d{0,14})$/`; the committed `3f1d2d2` has `\d`. A backslash was lost while the code was moved in Phase 4 (uncommitted, never deployed).
- **Effect (pattern confirmed with Node; callers read from code):** `OK:3`-`OK:9` match, `OK:10` and higher do not. Both `ledger.admit` and the API's `repository.admit` use it. From fence 10 the script would admit (charge 12 calls, take the lease, mark the run active) while the app reports `STORAGE_UNAVAILABLE` and never finalizes, so the charge is never released. Production fence was reported as 3; executions and manual comparisons both advance it.
- **Why the gate and both live runs missed it:** every test and verification namespace keeps the fence below 10. Their results stand but do not cover this.
- A scan of the added lines for other lost `\d`, `\s`, `\w`, `\b` escapes found no second case (a pattern search, not proof).
- Review progress: file list, hooks, remote and deleted-file references checked (no kept file refers to deleted code outside the status files); modified application, LegacyMart, config and e2e diffs read. **Not yet reviewed:** modified tests and docs, all new files, example env check.
- Proposed (needs approval): restore `\d`; add an offline regression test that admits through both paths with a fence of 10 or more, shown to fail on the current line; rerun the gate; finish the review. No Lua script changes.

### Step 2 continued: defect fixed, review finished, awaiting commit approval
Owner approved the fix and finishing the review ("Yes, fix and test"). This supersedes "Not yet reviewed" and "Proposed" above. **Still nothing staged or committed.**
- New `tests/integration/admission-fence.test.ts` (10 cases: ledger admission, and API execute then compare, after fences 3, 8, 9, 99, 12,344). On the defective line 6 failed (every case reaching fence 10 or higher) and 4 passed; after restoring `\d`, 10/10. The fixed line is identical to the one in `3f1d2d2`. No Lua script changed, so the real-Redis result is not invalidated; it still never exercised a fence of 10 or more, and neither will a hosted check while paused.
- Gate on the fixed code: frozen install (offline), `lint`, `typecheck`, `build`, `verify:trace` pass; unit 457/457; integration 226/226; browser 107/107; Playwright 13/13; `audit --prod` no known vulnerabilities; `secrets:test` 16/16; `secrets:tree` clean, 229 files; `secrets:history` clean; `git diff --check` clean.
- Review: modified diffs and new application, LegacyMart, route, test and export-contract files read (test and script files written earlier in these checkpoints were reviewed when written and by the gate, not all reread); deletions checked by name and for remaining references. No further defect found; this is one reviewer, who also wrote most of the code, not an independent review. Env examples: secret-like names in `.env.web.example` and `.env.target.example` are blank, `.env.example` is unchanged. No focused or skipped tests or `debugger` statements; no new deployment address, email address or user path found by pattern search.
- For the owner before committing: this file, in a public repository, now records the owner-reported production call counters and fence. No money amount or balance is recorded, but with the caps used in tests and docs the remaining calls could be inferred (docs/13 says not to show remaining budget publicly; it speaks of the public app).
- **Owner approved the local commit with these values kept ("Yes, commit").** The commit that contains this line is that commit. It is **not pushed or deployed**; "uncommitted" and "nothing committed" in the Phase 4 records above and below describe earlier points in time. The deployed apps still run `3f1d2d2`.

### Step 1 result (local only, 2026-11-28)
- New `scripts/smoke/g3-paused.mjs` (H1-H12). Usage: `node scripts/smoke/g3-paused.mjs <web origin> <target origin>`; https origins only.
- New `tests/integration/g3-paused-script.test.ts`, 9/9: the script passes against the real handlers on the **emulation** with invented origins (health and LegacyMart replies are stand-ins), leaving no budget, fence, claim, lease or ledger key and sending no model or target submission; stops after one request when not paused; sends no execute or compare once health stops saying paused; stops at the first failed check; prints no link, token, cookie, run ID or origin, and only the name of a request error. With the pause guard temporarily disabled 2 tests failed (restored).

| Gate command (final code) | Result |
|---|---|
| `pnpm.cmd install --frozen-lockfile` (run with `--offline`, nothing downloaded), `lint`, `typecheck`, `build` | pass |
| `test:unit` / `test:integration` | 457/457, 216/216 |
| `verify:trace` | pass, including execute and compare |
| `test:e2e` | 107/107 browser tests, 13/13 Playwright |
| `audit --prod`, `secrets:test`, `secrets:tree`, `secrets:history`, `git diff --check` | no known vulnerabilities; 16/16; 228 publishable files clean; history clean; clean |

48 untracked files: no trailing whitespace or conflict markers. Nothing staged, so `secrets:staged` has had nothing to scan. `secrets:history` covers committed history only. The status edits after this table were checked again with `git diff --check` and `secrets:tree`.

### Steps
1. **Local.** Write `scripts/smoke/g3-paused.mjs` (checks below) and test it offline against the real handlers on the emulation, including that it stops when health does not say paused. Then the whole gate on final code: `pnpm.cmd install --frozen-lockfile`, `lint`, `typecheck`, `test:unit`, `test:integration`, `build`, `verify:trace`, `test:e2e`, `audit --prod`, `secrets:test`, `secrets:tree`, `secrets:history`, `git diff --check`. (Frozen install, build, trace, e2e and audit last ran before the later test-only changes.)
2. **Commit (approval).** Review every changed, deleted and untracked file; check example env files hold placeholders only; stage by name; `secrets:staged`; commit with hooks.
3. **Push (approval; it also deploys both production projects).** First: the remote is the personal `KhubaibHassanSiddiqui/RuleZero`; hosted health says paused; the owner confirms web Production `RUNS_PAUSED=true` and reads `budget` and `fence` as a baseline (expected as above). Then push `main` with hooks.
4. **After the push.** `ci` and `secret-scan` succeed for the commit; both deployments are ready on that commit; build output shows no tracing error. Settings: no new web variable is needed (Phase 4 only removed env parsers). Recommended: leave LegacyMart `RULEZERO_PUBLIC_ORIGIN` unset until Phase 5, since nothing opens the popup yet.
5. **Hosted checks (approval).** Zero model cost. The script reads no secret, takes only the two public origins, and prints check names, status codes and booleans: never a challenge link, cookie or run ID. It first requires health `{"status":"ok","paused":true}`, rechecks that before every execute or compare, and stops at the first failure.
6. **Owner readback.** `budget` and `fence` equal the baseline (compare values, not order), with no `targets_*` field. Then record the results and stop for G3 review.

### Hosted checks and expectations
| # | Check | Expected |
|---|---|---|
| H1 | Health, both apps | web `200` paused; target `200` |
| H2 | Removed routes: web `owner-run` and three `spike` routes; target `/spike`, spike calculate, three diagnostic routes (each with its method) | `404` |
| H3 | `POST /api/session` | `200`; cookie `__Host-rz_session`, `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`; `Cache-Control: no-store`; no CORS header |
| H4 | `POST` with a missing or wrong origin, wrong content type, extra body field; create without a session | `403` or `400` as in docs/17 |
| H5 | `POST /api/challenges` once; LegacyMart `/editor/handoff` | `201` with a link on the exact target origin; handoff `404` while its variable is unset |
| H6 | Create with `mode:"api"` and with a foreign target URL | `400` |
| H7 | Five parallel creates with one idempotency key; then the same key with another body; then a new key | all `202` with one run ID; `409`; `429 BUSY` |
| H8 | Snapshot and events in separate requests | `200`, `QUEUED`, link redacted, cost `null`, contract-valid |
| H9 | A second session, and no session, on snapshot, events, export, cancel, execute, compare; a random run ID | the same `404` |
| H10 | Execute twice, then snapshot | `503 NOT_READY` both times; still `QUEUED`, no new event, no usage or target attempts |
| H11 | Compare and export on the queued run | `503 NOT_READY`; `409` |
| H12 | Cancel twice; snapshot, events, export; then a new create and its cancel | `202 CANCELLED`; terminal; export `200` and contract-valid; the second create is accepted (queue slot freed) |

Effects on the **production** namespace: two run records with their idempotency and queue keys, and rate counters, all with expiry (a run that never executes: 15 minutes); one stateless LegacyMart challenge. Creation uses 2 of the 20 per hour allowed for everyone. Estimated under 1,000 Redis commands. Budget, fence and claims are not written.

### Cannot be shown while paused
Any executing run on the deployment: ledger admission through the route, Chromium launch in the **execute and compare** bundles (removing the diagnostic routes also removes the only hosted browser check; local build and `verify:trace` are the substitute and prove less), held duration against `maxDuration` 300, progress polling, cancellation during work, reconciliation, target charging, freeze, holdout, successful compare, and real model behaviour. H7 sends separate requests but cannot show they reached separate instances. The popup is not checked while unset. So hosted evidence for G3's holdout, compare, partial-state and active-cancellation items stays **missing**; this plan does not by itself pass G3, and the owner decides what follows.

### Risks and rollback
Pushing `main` replaces both production apps. It removes the temporary code, and adds LegacyMart's public random-challenge route, which has no rate limit (release blocker 3; it stores nothing but costs function invocations). Rollback, owner action: promote the previous `3f1d2d2` deployments; those contain the temporary code, disabled only while its variables stay removed. New Redis keys expire and the old code does not read them.

## Real-Redis verification, second run: PASSED (owner-run, output supplied by the owner)
Owner approved one more run ("Approve second run") and ran the same command (99.21 s, 1/1 test passed), on the fixed check. The automated session sent no hosted command.
- `ledger: checks 28/28` (168 test keys) and `run state: checks 38/38` (269 test keys), all under `rz:verify:`. This includes `aModelIsFrozenOnce` (the empty `modelHash` fix, previously confirmed only on the emulation) and the Phase 3-shaped compatibility checks.
- `contest budget unchanged: true`; `contest fence unchanged: true`.
- `contest budget field order changed across 20 idle reads: true`: **observed on Upstash**, the same hash comes back in differing field order with no test running. This explains how the first run's order-sensitive check could return `false` on unchanged data; the first run's own two reads were not saved, so it stays recorded as failed.
- Application code reads one whole hash (`READ_SCRIPT`), and both the script and `storedRun` look fields up by name.
- Limits: parallel REST requests from one local process, not separate Vercel instances; no route or deployment was exercised. Which database the local settings point to was not separately confirmed. A later change to any ledger or run-state script needs a new run.

## Real-Redis verification, first run: FAILED (owner-run, output supplied by the owner)
Owner approved one run ("Approve Redis run") and ran `pnpm.cmd test:redis:live apps/web/tests/live/run-ledger.test.ts` (79.72 s, exit code 1). The automated session sent no hosted command.
- `ledger: checks 28/28` (168 test keys) and `run state: checks 38/38` (269 test keys), all under `rz:verify:`.
- **`contest budget and fence unchanged: false`**, which failed the test. **This run is not a pass.** It also does not satisfy the G3 real-Redis requirement. No rerun without new approval; `RUNS_PAUSED` stays true.

Code review afterwards (no Redis access, no env file read):
- No path to a production key was found. Both suites reject any key outside `rz:verify:<id>:`; every key argument of every `redis.call` in the two production script files and two verification files comes from `KEYS` (directly or through a local set from `KEYS`); no key name is built from text; the end-of-run expiry covers only keys that passed the guard. The only other direct calls are the two read-only reads of production `budget` and `fence`.
- **Defect in the check:** it compares the `HGETALL` reply as one ordered string. Redis does not guarantee `HGETALL` field order, so two reads of an unchanged hash with several fields may differ. The comparison was rewritten in Phase 4 (the committed version compared the budget hash the same way, without the fence).
- **Likely cause, not proven:** Upstash returned the fields in a different order. The earlier passing live run came before the first paid run, so the production hash was probably empty then, and an empty hash cannot show this. Upstash's ordering has not been observed.
- **Not ruled out:** a real change between the two reads (for example by another writer). The run saved only the boolean, so its two reads cannot be compared again.

Needed before another run: (a) the owner checks production `budget` and `fence` against the ledger-rule expectation and reports only whether they match: `calls_total` 16, `calls_development` 16, `cost_total` 0, `cost_development` 0, no `targets_*` fields, fence 3 (never read before, so this is a derivation); (b) with owner approval, change the check to compare sorted field/value pairs, report budget and fence separately, and report whether repeated reads with no test running between them differ in order.

**(a) Done, owner-reported:** after the failed run the owner viewed both keys in the Upstash console and reports that all the expected values above match. No value was read by the automated session; which database the local settings point to was not separately confirmed. This is strong evidence that the verification did not charge or overwrite the production values: its Phase 3 compatibility case seeds these same numbers, but the steps after the seed would leave fence 4 and `targets_*` fields. It does **not** prove that field order caused the `false`, and it does not turn the run into a pass. (b) awaits approval.

**(b) Done, offline only (owner-approved, "Yes, fix the check"; supersedes "(b) awaits approval").** Only test code changed: new `tests/live/contest-state.ts`, used by `tests/live/run-ledger.test.ts`, and new `tests/integration/contest-state.test.ts`. Production code and every ledger and run-state script are unchanged.
- Compares every budget field and value, sorted by field name, plus the fence; budget and fence are reported separately and both must be unchanged. A reply of an unexpected shape fails the check.
- Before either suite, 20 budget-only reads report whether the field order changed between them. It decides nothing; `false` would not show the order is stable.
- The two scripts are single `HGETALL` and `GET` reads (a missing fence reads as empty: the emulator and Redis differ on a missing key without it).
- Offline results: new tests 18/18; with the sort removed 4 failed, with the budget comparison disabled 8 failed, with the fence comparison disabled 2 failed (temporary edits, restored); `lint`, `typecheck` pass; unit 457/457; integration 207/207; `secrets:tree` clean, 226 files; `git diff --check` clean; no whitespace or conflict findings in the two new files; nothing staged. Build, `verify:trace`, `test:e2e` and `audit` not rerun: no application code changed.
- **Not shown:** anything on Upstash. A new owner-approved run is needed. Expected: the field-order line (`true` or `false`), `ledger: checks 28/28`, `run state: checks 38/38`, every test key under `rz:verify:`, `contest budget unchanged: true`, `contest fence unchanged: true`. It adds read-only production reads: 20 for the order probe plus budget and fence before and after.

## Phase 4 checkpoint B (2026-11-28, Windows 11, local only): offline checks pass; awaiting owner review
**Secret-scan finding resolved (owner-approved, "Yes, fix it"; supersedes the blocked entries below, kept as history).** The test constant was renamed to `STORE_STUB` in the harness and the one test importing it; its value is unchanged, and no scanner rule, hook or allowlist was touched. Rerun on that code: `secrets:test` 16/16; `secrets:tree` **clean, 224 publishable files**; `secrets:history` clean; lint, typecheck pass; unit 457/457; integration 189/189; HTTP end-to-end 2/2; `git diff --check` clean; 44 untracked files with no trailing whitespace or conflict markers. Frozen install, build, `verify:trace`, the full `test:e2e` and `audit --prod` were not repeated: they passed on the same production code, and only those two test files changed since. Nothing is staged, so `secrets:staged` has had nothing to scan.

### First attempt (history): stopped on the finding
The owner accepted D1-D16 ("Accept all"). Nothing is committed, pushed or deployed. No hosted Redis command, gateway or paid request, download or subagent. **G3 is not passed.** The deployed apps still run `3f1d2d2`, including the temporary code.

### Blocking: `secrets:tree`
- `pnpm.cmd secrets:tree` is **BLOCKED**: one finding, rule `rulezero-secret-assignment`, `apps/web/tests/fakes/api-harness.ts` line 63 (redacted report). The line gives the storage-token variable a **constant** holding a made-up test placeholder; the rule reads the constant's name as the value. No real secret is involved.
- Per CLAUDE.md the work stopped there. Nothing was changed to clear it; no rule, allowlist or hook was touched. `secrets:history` is clean (this code is not committed); `secrets:test` 16/16.
- **Proposed (needs approval):** rename that constant in the test harness to a shorter name the rule does not read as a value, then rerun all three secret commands and the tests that import it.

### Built
- Run state machine, snapshot and start-run Zod forms, new `contracts/run-export.schema.json` v1 (D3) with parity tests.
- Redis run repository: `create`, API admission and finalization **composed from the ledger's own Lua fragments**, fenced `append` (idempotent by revision, the only write resent), `chargeTarget`, `control`, queued and active cancel, `reconcile` (releases nothing), owner-checked reads, compare begin/end on the one `active` lock, rate limits. `reserve` and `settle` Lua are unchanged; `admit` and `finalize` were split into fragments and `LEDGER_OUTCOMES` gained `NOT_FOUND`, `NOT_QUEUED`, `TARGET_CAP`.
- Durability: `run-journal.ts` (checkpoint before every model dispatch and target submission, per-attempt records, freeze before holdout, latched failure, leak guard, cost kept private), a 2 s cancel watcher that aborts the gateway fetch and browser, one finalization, reconciliation on reads.
- API: session, create, execute, snapshot, events, cancel, compare, export, `POST /api/challenges`. `request.signal` is not wired to cancel.
- 18A: LegacyMart `POST /api/challenges/random` and `/editor/handoff` (404 unless `RULEZERO_PUBLIC_ORIGIN` is set; owner-set, not a secret); `parseChallengeHandoff` for Phase 5.
- D14: all listed temporary code removed **from the tree**. Gitleaks rules, claim keys and the ledger's one-time admission were kept. `verify:trace` now covers execute and compare.
- Docs: `docs/17-api.md` (API reference, retention, limits, client flow); Phase 4 decisions in docs/06 and 13; contracts README, docs/15, 16, README.

### Commands (final code unless noted)
| Command | Result |
|---|---|
| `pnpm.cmd install --frozen-lockfile`, `lint`, `typecheck`, `build` | pass |
| `test:unit` / `test:integration` | 457/457, 189/189 |
| `verify:trace` | execute and compare OK (272 files rebuilt, 4 Chromium archives each) |
| `test:e2e` | 107/107 browser tests, 13/13 Playwright |
| `audit --prod`, `secrets:test`, `secrets:history`, `git diff --check` | no known vulnerabilities; 16/16; clean; clean |
| `secrets:tree` | **BLOCKED** (above) |

- The untracked-file whitespace check did not run properly (the `grep` pipeline exited 123); redo it.
- Built manifest: `maxDuration` 300 for execute, 60 for compare (configuration only).
- **Counts changed:** before Phase 4 unit+integration were 688/688. D14 removed 126 of them: tests only of the removed code (files `ledger`, `limits-probe`, `owner-run`, `spike-adapter`, `spike-diagnostics`, target `diagnostics`, and the spike or owner parts of `browser-policy`, `env`, `health`, `paid-policy`, `budgeted-model`, `run-ledger`, target `target`). Also removed: `spike-sessions` and `spike-failures` (6 browser tests; the serverless-flag two-browser case was ported to `adapter-lifecycle`, redirect, cancel, closed-browser and fresh-session cases were already covered), live `upstash`, `e2e/phase2-diagnostics`, and 4 diagnostic tests in `foundation.spec` (replaced by "removed routes are absent" and "API fails closed").
- The existing exhaustive rule-engine test took 3.5 s alone and exceeded its 5 s limit twice when unit and integration ran in **one** vitest command beside the new CPU-heavy cases. It passes in the separate gate commands. Unchanged; thin margin. The earlier unidentified integration failure did not recur.

### Evidence (local; Redis is the **ioredis-mock emulation**; model replies **scripted**)
- `tests/browser/api-http.test.ts` over real HTTP: built LegacyMart, real Chromium, orchestrator, repository, ledger Lua and evaluator: create, execute with concurrent polling, COMPLETE with 2 counterexamples and 30/30 holdout, all events once in order, compare 218.30 = 218.30, export; only challenge page, assets and quote requests reached the target. Second case: a real random challenge, with no hidden setting name in Redis values, model requests, events, export or logs, and no admission or call when creating it.
- Integration: lifecycle and contracts; concurrency and cancellation (during a model call, during a submission, just before finalization); ownership on six routes; session and origin; limits; every pre-dispatch guard; failed append, charge, reserve, settlement and freeze; lost append reply; outage, 503 and reconciliation. Popup hand-off checked in Playwright, including a foreign opener receiving nothing.
- `tests/live/repository-verification.ts`: **38/38** on the emulation, including compatibility with Phase 3-shaped state (synthetic numbers). A temporary mutation test (deleted) removed 15 rules one at a time in memory; all 15 were caught. The first attempt was invalid (the emulator shares data between instances) and was rerun with separate namespaces.
- Contention was parallel calls in **one process**: not separate instances.

### Found and fixed during testing
1. A missing `HMGET` field is truthy in the emulator but `false` on Redis; the freeze was refused. `modelHash` now starts as an empty string and is compared explicitly. **The live run must confirm this on Redis.**
2. Manual compare rejected an unchanged form because stored keys came back in schema order; snapshots are now compared canonically.
3. After a settlement that could not be written, no model call followed but **target submissions continued**. It now ends the run like any failed durable write (stricter than Phase 3).

### Implementation choices to review
No session on create or challenge: 403 `ORIGIN_DENIED` with "A valid session is required." (docs/06 lists no code for it). Compare: busy 409 `BUSY`, quota 429 `BUDGET_EXCEEDED`. If a target charge is refused mid-batch (deadline, cap), recorded evidence is kept but that batch's earlier probes are not analysed for counterexamples. The read limit (90 a minute per session) allows one tab polling every 2 s, not two; 240 global is about four viewers.

### Redis commands (measured on the emulation: one per script plus each `redis.call`)
One run with 41 submissions and 7 calls: **1,342**, without idle watcher reads (about 3 each). Create 15, snapshot poll 9, events poll 8, export 12, compare 28. A 2 s viewer is about 17 per tick. Consistent with the checkpoint A estimates; Upstash's own billing was not observed.

### Proposed real-Redis verification (D16; **not run, not approved**)
After the secret-scan fix, the owner runs:
`pnpm.cmd test:redis:live apps/web/tests/live/run-ledger.test.ts`
- Runs the ledger checks (28) and the run-state checks (38). Writes only under `rz:verify:<random>:` (a guard rejects any other key; scripts touch only passed keys). Run data lives at most 600 s; every test key, including test counters and claims, gets a 600 s expiry at the end. A killed process can leave only test counters, fence or claims without one.
- Reads the contest budget hash and fence number before and after and prints only whether they are unchanged. Consumed production claims cannot be touched: no key outside the test prefix is passed.
- Output: check names, booleans, totals. Expected: 28/28, 38/38, all keys under `rz:verify:`, contest budget and fence unchanged. Probably 1-2 minutes and under 15,000 commands (estimate).
- Limit: parallel REST requests from one local process, not separate Vercel instances. Any later script change needs a new run.

### Still open
Real Redis; anything hosted (checkpoint C plan not written); real model behaviour on this path; Vercel duration, bundle launch, cancellation and cold starts; branch coverage; selected-repeat nondeterminism detection (**open before judging**); the G2 reply-limit concerns; API fallback; gateway cost reconciliation.

### Note on a command mistake
A reference search used the glob `.env*` at the repository root, and a later command with the same glob was stopped by the permission classifier. The output of the first showed lines from `.env.web.example` only. Whether an ignored env file exists at the root was not checked; if it does, that search read it without printing a matching line. The glob was not used again.

## Phase 4 checkpoint A (2026-11-28): plan only; accepted by the owner ("Accept all", D1-D16)
**What ran:** reading of specs, contracts and code; `git status`, `git log`, `git ls-files`, `git remote -v` (tree clean at `3f1d2d2`); one Vercel documentation search and one web search. No test, build, install, Redis, deployment, gateway or paid request. No file changed except this one. No subagent.

**Looked up:** Vercel aborts `request.signal` on client disconnect only where `vercel.json` sets `supportsCancellation` (this repo has no `vercel.json`). Upstash bills an `EVAL` as one command **plus one per `redis.call` inside it** ([billing docs](https://upstash.com/docs/redis/overall/billing), via search summary). The storage limit of the owner's plan is unverified.

### Scope and files
- **New, web:** routes `api/session`, `api/runs`, `api/runs/[id]` and its `execute`, `events`, `cancel`, `compare`, `export`; HTTP handlers, errors, request guard and session cookie under `infrastructure/`; `ports/run-repository.ts`; `redis/run-repository.ts` and its scripts; application `run-service`, `run-journal`, `execute-run`, `compare-run`, `export-run`; Zod forms of `start-run` and `run-snapshot` (**none exist yet**); the state machine; `docs/17-api.md` (synthetic examples only).
- **Changed:** `orchestrator.ts`, `run-events.ts`, `experiment-runner.ts`, `experiment-run.ts`, `experiment-tools.ts`, `verifier.ts`, `budgeted-model.ts`, `run-ledger.ts`, `run-ledger-scripts.ts`, `ports/budget.ts`, `config/env.ts`, `next.config.ts`, `verify-serverless-trace.mjs` (execute and compare routes), live verification, E2E, TASKS, this file. `agent-session.ts` only if needed.
- **Target (only after D12/D13):** random-challenge endpoint and generator, optional hand-off page, `RULEZERO_PUBLIC_ORIGIN` (not a secret; owner sets it).
- No new dependency and no new secret type, so no new Gitleaks rule; every existing rule stays.

### Redis keys (prefix `P` = `rz:v2:<namespace>:`)
| Key | Content | Expiry |
|---|---|---|
| `P active`, `budget`, `paused`, `fence`, `rate:gateway` | unchanged; `budget` gains `targets_total`, `targets_<phase>` (absent = 0, no backfill of Phase 2/3 submissions) | `active` 360 s (compare 90 s); `rate:gateway` 60 s; others none |
| `P run:<id>`, `calls:<id>` | existing ledger record and reservations, unchanged shape; `calls` gains a private per-call gateway cost (D2) | `RETENTION_HOURS` from admission |
| `P owner-run:<id>` | consumed one-time claims, kept | none |
| `P doc:<id>` | owner HMAC, request hash, **target URL**, status, round, version, latestSeq, counters, usage, cancel flag, times, error code, lease identity, frozen model and hash, verification, manual quota, stored bytes | run expiry |
| `P events:<id>`, `obs:<id>`, `models:<id>`, `manual:<id>`, `report:<id>` | ordered events; attempts (observation, kind, purpose); candidates; comparisons; terminal report | run expiry |
| `P idem:<ownerHash>:<uuid>` | request hash and run ID | follows its run |
| `P queue:<ownerHash>` | the owner's one queued or active run | follows its run; deleted when it ends |
| `P rl:<route>:<scope>:<window>` | fixed-window counters, global and per owner | window |

`doc:` is separate from `run:` because ledger admission treats an existing `run:<id>` as `DUPLICATE`. No `KEYS`/`SCAN`, no flush; scripts touch only passed keys; no `cjson` (emulation support unverified).

### Atomic operations
`create` (rate, idempotency same/changed, one per owner, doc + idem + queue) · `admit` (existing ledger admission **plus** owner, `QUEUED`, not cancelled, global target headroom; sets `DISCOVERING`) · `reserve`, `settle` (**unchanged**) · `append` (live lease identity, active status, expected version and next seq, size caps; events, observation, candidates, doc fields; returns the cancel flag) · `chargeTarget` (lease, pause, cancel, Redis-clock deadline, run and global target caps) · `freeze` (lease, no earlier freeze; model, hash, event) · `requestCancel` (owner; sets doc and ledger flags; ends a queued run) · `finalize` (live lease and active status, once; terminal fields and events, report, existing release of never-reserved calls, lock and queue removal; a set cancel flag selects `CANCELLED`) · `reconcile` (active status and no matching live lease: terminal, **releases nothing**) · `compareBegin`/`compareEnd` (owner, terminal with frozen model, quota ≤5, global target cap, takes and frees `active`; a started compare stays counted) · `ownedRead` (rate, owner, snapshot or events).
An appended batch whose reply is lost may be resent once (idempotent by version). Reservations, charges, admission and finalize are never retried.

### State machine
`QUEUED -> DISCOVERING` (admit only) or `CANCELLED` · `DISCOVERING -> COLLECTING` · `COLLECTING -> INFERRING | VERIFYING` · `INFERRING -> CHALLENGING | VERIFYING` · `CHALLENGING -> COLLECTING | INFERRING | VERIFYING` · any active `-> PARTIAL | FAILED | CANCELLED` · `COMPLETE` only from `VERIFYING`. Terminal states never change; compare changes only the manual quota and rows. Cancel against finalize: the first script wins; an accepted cancel (non-terminal at acceptance) always ends `CANCELLED`, keeping evidence. Reconciled runs get `errorCode INTERRUPTED`: `CANCELLED` if cancel was set, else `PARTIAL` with evidence, else `FAILED`. Never resumed.

### Compatibility with existing state
Same namespace, counters, reservations and claims; nothing reset or migrated. Admission charges the same fields, 12 calls per run; no earlier usage is charged again and no remaining allowance is assumed. A Phase 3 ledger record has no `doc`, so every route answers 404 for it. Tests seed Phase 3-shaped state (synthetic numbers, a consumed claim, a closed and an open ledger record) in an isolated namespace and check the new scripts against it. **Changing admit, finalize and cancel invalidates the 28-check real-Redis result:** the whole verification is rerun with the new checks.

### Durable writes
- `emit` stays synchronous (validate, assign seq, queue); the recorder gains an awaited `flush()` into an injected sink (in memory by default).
- Enforced at boundaries, not only by orchestrator convention: the model wrapper flushes before reserve; the browser wrapper flushes and charges the target attempt before each submission.
- `ExperimentRunner` gains an awaited per-attempt hook: observation and `experiment_result` are committed together before the next submission (today the event is emitted after the whole batch).
- Freeze is committed before the holdout browser is created or the seed read. Verification progress is stored with each holdout attempt.
- The first failed write latches: the run signal aborts, no further reserve or submission happens, `COMPLETE` is impossible, finalize is tried once. If it fails, execute answers 503 and reconciliation ends the run after lease expiry with the envelope still charged.
- Terminal `stage_changed` and `run_ended` are committed only by `finalize`.

### Cancellation of work in progress
Cancel may reach another instance, so Redis is the only channel. Execute owns an abort controller. Every write returns the cancel flag, and a watcher reads it every 2 s while no write has happened. On abort the signal stops the gateway fetch (unknown usage stays charged) and closes the browser (the attempt is recorded as `CANCELLED`). Appends stay allowed after cancel; reserve and charge refuse. `request.signal` is **not** wired to cancel, so a refresh does not kill a run; `supportsCancellation` stays off. A platform kill relies on lease expiry and reconcile, not on `finally`.

### Retention and size limits
- Session cookie 24 h (D11). Never-executed run: 15 min (D9). From admission: until `createdAt` + 24 h, at least 1 h after admission. Challenge links still expire after 24 h; then compare reports the target unavailable and stored evidence stays readable.
- Request body ≤16 KiB. Events ≤500, ≤8 KiB each, ≤768 KiB per run, with the existing reserved terminal slots. Observations ≤105. Candidates ≤9, ≤16 KiB each. Report ≤64 KiB. Event page ≤100. Export ≤1 MiB. About 1 MiB per run worst case (typical size not measured).

### Estimated Redis commands (billed, inner calls included; estimates, not measurements)
| Work | Estimate |
|---|---|
| Per attempt (charge + record) / per paid call (reserve about 32 + settle about 8) | about 14 / about 40 |
| Run like G2 run 3 (54 attempts, 9 calls, 46 s) | about 1,500 |
| Worst run (100 attempts, 12 calls, 180 s) | about 2,500 |
| One poll tick (snapshot + events) / viewer at 2 s for 180 s | about 13 / about 1,200 |

Against 500,000 per month (owner-reported): about 135 worst or 250 typical watched runs; the 120 judging calls cap paid runs far below that. Terminal runs are not polled. **Abuse can still drain the quota** (a refused request costs commands; signature-invalid cookies cost none). Runs then fail closed, but the demo is unavailable. Release blocker without a Vercel firewall rule (needs approval).

Proposed limits (owner / global): create 2 per hour (docs/08) / 20 per hour; execute 6 / 30 per minute; reads 90 / 240 per minute; cancel 10 / 60 per minute; compare 10 / 30 per minute; challenge creation 5 per 10 minutes / 30 per hour. No per-IP limit.

### Acceptance tests (offline)
- **Concurrency:** parallel create and execute; same and changed idempotency; one lease; expiry; stale append, freeze, finalize, state change; duplicate reservation, settlement, finalize; reconcile; cancel against finalize both ways; execute on active and terminal runs.
- **Budget and failure:** every cap including rate and global target, both enforcement modes, pause flag and `RUNS_PAUSED`, deadline, ambiguous provider failure, unknown usage, Redis down at each barrier; assert zero dispatches and submissions after any refusal.
- **Security:** missing, tampered, expired cookie; bad Origin and content type; a second session on every run route (same 404 as missing); bad URL, body, cursor; rate limits across new cookies; no token, secret or cost in responses, logs, events, exports.
- **Persistence and verification:** pagination without gaps or duplicates, reads from a second repository instance, terminal immutability, freeze before seed, holdout isolation, null accuracy, partial and failed outcomes, compare quota and no model or score change, export contract and size, unavailable target, cleanup, shared lock.
- **HTTP end to end:** handlers served over a local HTTP server in the test: create, execute with concurrent polling, snapshot, compare, export; real orchestrator, Lua (emulation), Chromium tools and evaluator; scripted model replies injected as dependencies. Production wiring has no switch that selects a fake.
- **18A (if approved):** random settings valid, observable and not returned; setting names and preset names absent from web Redis values, model requests, events, export and logs; creating a challenge makes no admission, reservation or completion.

### Risks
New Lua is proven only on the emulation until the live rerun. Per-write latency adds to the 180 s (not measured on this path). The two reply-limit concerns from G2 remain open; random challenges may produce larger models than the one run so far. The one unidentified integration failure is still open. Upstash request and storage limits are unverified. The execute and compare bundles cannot be shown to launch Chromium on Vercel while paused.

### Not possible while paused (no pause exception proposed)
Hosted execute beyond refusal; held duration and platform behaviour near `maxDuration`; hosted active-run polling, cancellation, durable writes, lease expiry, freeze and holdout; Chromium in the execute bundle; hosted compare (needs a frozen model) and its bundle; export with evidence; a gateway call from the new route. The Phase 0 deferral "duration limit on the real execute route" can therefore be met only for configuration. Hosted checks possible after approval: health, cookie attributes, origin and content refusals, create, idempotency, queue cap, ownership isolation, snapshot and events across requests and a redeploy, queued cancel, execute 503 with the run still `QUEUED`, compare 409, cancelled-run export. These write run keys into the production namespace.

### Decisions needed (recommendation first)
- **D1 `targetUrl`** (required by `run-snapshot`; docs/07 shows host and path only): return `<origin>/challenge/[redacted]`; no contract change.
- **D2 cost** (`costMicrousd` in snapshot and events; docs/13 "display run cost"; owner wants spend private): public snapshot, events and export always `null` with `unknown`; stored events are written that way; gateway per-call cost kept only in private `calls:<id>` for 24 h. Update docs/13.
- **D3 export:** no schema exists. Approve `contracts/run-export.schema.json` v1: `exportVersion`, `generatedAt`, redacted snapshot, input domain, effective limits, candidates with scores and agent-stated limitations, rankings, challenges, counterexamples, revisions, frozen record, observations with attempt kind and purpose, verification (summary, seed, distribution, planned, missing, submissions, differences, errors by code, stop reason, low match), manual comparisons, call usage without cost, limitations. Any terminal run; 409 otherwise.
- **D4 tool and revision events:** no new type. Tools show as `agent_decision` plus linked `experiment_result`; revision records are in the export (during a run a UI sees new candidates after counterexamples). Alternative: add a `revision` event (contract change).
- **D5 snapshot limits and revisions:** no new fields; documented limits in the API reference, effective limits and revisions in the export.
- **D6 compare reply:** docs/06 lists `{actualCents,predictedCents,match,observationId}`; the Phase 4 prompt also asks for the exact difference. Add `differenceCents` (predicted - actual). A failed target answers 502 with the domain code and uses one quota unit; no retry (one compare, one submission).
- **D7 unavailable target:** no new code; an expired link answers `TARGET_UNSUPPORTED` with an "unavailable, may have expired" message. RuleZero never reads the token.
- **D8 admission errors:** paused or incomplete config 503 `NOT_READY`; `BUSY`, `RATE_LIMIT` 429; any cap 429 `BUDGET_EXCEEDED` with no numbers; storage 503. The run stays `QUEUED`. `mode: api` 400 (fallback not built). 202 body `{status}`. Create stays allowed while paused; execute and compare are refused.
- **D9 queued runs:** expire after 15 min if never executed (docs/06 "short-lived"; differs from the general 24 h, also for their idempotency key). A second create by an owner with a queued or active run: 429 `BUSY`, after reconciling a dead one.
- **D10 manual attempts:** docs/13 counts the 5 comparisons "separately"; the Phase 2 note counts manual within the 70 non-holdout. Count them separately: quota of 5 plus the global target cap.
- **D11 session:** 24 h; `POST /api/session` with a still valid cookie renews the same owner for 24 h (otherwise a late run outlives access to it). Strict alternative: never renew.
- **D12 Instant Discovery:** see options below; recommended A1.
- **D13 Custom Blind Challenge:** recommended popup.
- **D14 temporary code:** remove it all in this phase (list below).
- **D15 deferrals:** below.
- **D16 live verification:** the rerun uses `rz:verify:` only and is proposed at checkpoint B.

### Section 18A options
| Workflow 1 | New | Main risk | Effort |
|---|---|---|---|
| **A1 (recommended):** web `POST /api/challenges` calls the exact configured target `POST /api/challenges/random` and returns `{challengeUrl, expiresAt}`; the client then uses the normal create and execute | one route each; two small response shapes; no contract change | web server calls a creation endpoint: fixed URL, no redirects, timeout, size cap, strict reply, `TargetRef` check; browser allowlist unchanged | small |
| A2: the same, but the web route also creates the run and returns `{runId}` | composite idempotency | a second create path; the link never reaches the browser | medium |
| B: the browser calls the target with exact-origin CORS | target route, CORS, one origin variable | RuleZero cannot rate limit it; CORS does not stop non-browsers | small |

The random generator uses `crypto.randomInt` on LegacyMart, returns no settings, notes or seed, and resamples until the existing redundancy check is empty and at least two discount rules are active.

| Workflow 2 | New | Main risk | Effort |
|---|---|---|---|
| **C popup (recommended):** a LegacyMart hand-off page posts `{type, version, challengeUrl, expiresAt}` to the exact RuleZero origin; the client checks origin, source window and shape; the server rechecks the URL | target page, `RULEZERO_PUBLIC_ORIGIN` | popup blockers (open on a direct click; manual link as fallback); no header change | small to medium |
| D iframe with the same message | same page, plus `frame-ancestors <RuleZero origin>` for that route only | loosens a header; clickjacking surface | medium |
| E redirect carrying the link | return route | link in URL and history; redirect handling. **Reject** | small |
| F proxy through RuleZero | — | settings would reach RuleZero. **Forbidden** | — |

Phase 4 builds only the approved target page, endpoint and a tested message validator; the RuleZero button and listener are Phase 5. Manual link (workflow 3) is the existing create route.
**LegacyMart public endpoints** (create, random, calculate): no rate limit, no datastore, compute cost only, no paid AI; direct calls bypass RuleZero. Phase 4 fix not needed; **new Phase 6 release blocker** (firewall rule or equivalent, owner approval).

### Temporary code (D14: remove in Phase 4; no remaining required check uses it, since no pause exception or hosted diagnostic is planned)
Web `app/api/spike/`, `spike-auth.ts`, `browser/spike.ts`, `browser/spike-adapter.ts`, `redis/{admission,scripts,probe,limits-probe}.ts`, `parseSpikeEnv`, `SPIKE_TOKEN` in the env example; `app/api/owner-run/`, `infrastructure/owner-run/`, `parseOwnerRunEnv`, `ownerRunPolicy`; target `app/api/diagnostics/`, `diagnostics.ts`, `TARGET_DIAGNOSTICS`, `/spike`, `api/spike/calculate`, `spike-quote.ts`; `scripts/smoke/{g0,phase2,owner-run}.mjs` and their package scripts; their tracing and `verify:trace` entries; tests and fakes only for these (`ledger`, `limits-probe`, `owner-run`, `spike-*`, `phase2-diagnostics`, live `upstash`, the diagnostic parts of `env`, `health`, `target`, `foundation`, `run-ledger` tests; `owner-run-harness`). Before deleting `spike-sessions`, confirm the adapter tests keep its serverless-flag and fresh-browser coverage, or port it. **Kept:** all Gitleaks rules, the ledger's one-time admission support (scripts and checks), claim keys. Test counts will drop; each removed test will be listed.

### Proposed deferrals (owner decides)
Selected-repeat nondeterminism detection (G3 does not need it; **open before judging**); API fallback; per-IP limits, firewall and LegacyMart rate limits (release blockers); `revision` event and snapshot limit fields; hosted active-run, duration and compare evidence (blocked while paused; release blocker); branch coverage (needs a download). If time runs short, in this order: the custom popup (manual link remains), then the rest of 18A. Not deferred: priorities 1-4.

**Next:** the owner answers D1-D16; then implement offline and stop at checkpoint B. Nothing is committed.

## Phase 3 push (live-test step 3; owner-approved, 2026-11-28)
Checked by the automated session unless stated. This supersedes the earlier "not pushed" and "not deployed" notes.
- Before it: approved push URL; repository public, user-owned, not a fork (public API); remote `main` at `1b79cf0`, local one commit ahead with a clean tree. The pre-push history scan passed; remote `main` then matched `2fd9d0e792094800404e5bfd35674cd42dce7173`.
- `ci` run 46122906716 and `secret-scan` run 46122906715 succeeded; both jobs had no unsuccessful step (18 and 10 steps). The CI logs were not read, so test counts on Linux are not recorded. Vercel reported both deployments completed.
- By request at 12:52 local: web health 200 paused; target health 200, `/spike` and `/editor` 200. `/api/owner-run` POST for `preflight`, `run` and `cancel`, without a token and with a made-up one: 404 with an empty body; GET: 405 with an empty body (framework refusal, which shows the route exists). Three web diagnostic routes (no token) and three target diagnostic endpoints: 404 empty.
- This shows the deployed route loads and is closed. It does not show that any open behaviour works on Vercel. No variable was set or read, no challenge created, no gateway or paid request made.
- **Still open from step 3 (owner):** `pnpm.cmd owner:run closed` with a throwaway value in a real terminal, to exercise the hidden input.
- These records are not committed.

### Terminal check and step 4 (owner-reported, 2026-11-28)
- The owner pasted `pnpm.cmd owner:run closed` from a real PowerShell terminal, with a throwaway value: **4 passed, 0 failed** (web health 200 paused; `preflight`, `run`, `cancel` 404 and empty). The input prompt showed no characters in the pasted output. This closes the step 3 item and the "hidden input untested" gap for this one use.
- The owner then reported that the environment variables are set and the web app redeployed. **Not verified:** the automated session read no variable and holds no token.
- Checked by request at 12:59 local, without a token: web health 200 paused; target health 200; `/api/owner-run` (three actions) and the three web diagnostic routes 404 empty. Without a token the entry point looks the same open or closed, so this says nothing about whether it is enabled; preflight will.
- **Correction to the plan's order:** preflight needs the challenge URL, so the owner creates the blind challenge **before** step 5, and the same link is used for the run (it expires after 24 h). The private confirmation of key expiry and balance and the paid-run approval stay in step 6.

### Preflight, step 5 (owner-run, owner-reported, 2026-11-28)
- The owner pasted `pnpm.cmd owner:run preflight` against the deployment of `2fd9d0e`: **9/9 PASS, READY, no completion requested**: `policy`, `gatewayListsBothModels`, `storageReachable`, `pauseFlagClear`, `noActiveLease`, `approvalUnused`, `envelopeFits`, `targetInspected`, `diagnosticsDisabled`; controls seen: 4 fields, 1 action, 1 output. The pasted output held no token or URL. The automated session did not run it, and the run time was not reported.
- Taken from the checks (not otherwise observed): from Vercel, the adapter's client listed both aliases, the plain storage reads worked on the configured Redis, the owner policy built from the Production settings, and the new bundle launched Chromium and inspected the owner's challenge.
- It does **not** show a completion, a ledger write or script on this deployment, a browser submission through this route, or the cost header.

### Live run 1, steps 6-7 (owner-run, 2026-11-28): FAILED, `MODEL_TRUNCATED`. G2 NOT passed
**Source:** the owner approved the run after the private expiry and balance checks (values not shared), ran it once and pasted the output. The automated session read only the shareable evidence file (costs withheld); it did not open the private cost file, did not run the script and read no Vercel logs or variables. Run ID `71893689-4500-4305-a465-1714ce47d36d`, deployment of `2fd9d0e`.

| Call | Alias | Request bytes | Prompt / completion / total tokens | Latency | Result |
|---|---|---|---|---|---|
| discovery | `claude-haiku` | 2186 | 735 / 103 / 838 | 886 ms | accepted |
| experiment | `claude-haiku` | 1679 | 548 / 500 / 1048 | 2144 ms | cut off at `max_tokens` |
| experiment, the one repair | `claude-haiku` | 1789 | 590 / 500 / 1090 | 2477 ms | cut off at `max_tokens` |

- 3 paid dispatches, 2,976 reported tokens, all usage complete; elapsed 10.2 s; every settlement `OK`, finalize `OK` (so by the ledger's rules 3 calls stay charged; counters not read). **0 target submissions; no candidate, challenge, counterexample, revision, frozen model or holdout.** No cost figure is recorded here.
- **Shown by this run:** budget-protected LiteLLM calls from the Vercel runtime through the ledger (the Phase 0 deferral "gateway call from Vercel through budgeted code" is met for these calls); `max_tokens` enforced; a real Haiku discovery decision that passed mapping validation; the repair limit and fail-closed end worked. The evidence says cost source `provider`, which requires the cost header on all three replies, so the header name is right (billing match still unverified).
- G2 items 1-3 and 4c are **not** shown; 4a, 4b and the hosted check are.
- **Offline reproduction** (temporary test, deleted): a cut-off experiment reply and cut-off repair give the same status, dispatch sequence, 3 reserved calls and no submission. The behaviour is reproduced; the reason the real reply was long is **inferred**, because its text was not kept.
- **Likely cause: the reply-size assumption was wrong.** The discovery reply, if compact, was about 2.25 characters per token, not the assumed 3. At 2.25, a compact batch of 12 typical inputs is about 495 of the 500 tokens, so wider values or any extra formatting overflow. The repair only asked for "shorter" and gave no smaller number.
- **Input estimate also optimistic:** measured 2.97-3.06 request bytes per token, not 4. A 10,000-byte request would be about 3,300 input tokens, above docs/13's 2,500 estimate. The reservation bound (bytes + 256 + cap) stayed above real usage on all three. These three calls do not establish density for Sonnet or large contexts.
- **My omission:** the approved safe failure details keep nothing for a truncated reply, because the adapter drops its text before they are recorded (`rejectedReply: null`).
- **Proposed, not made (needs approval):** (1) ask for at most 8 inputs from Experiment and 10 from Adversarial (contract and hard limit stay 12; no output cap raised); (2) ask for no spaces or line breaks and a shorter purpose, and after truncation ask for at most half as many inputs; ask Hypothesis for fewer cited IDs and one short limitation; (3) keep length and opening kind of truncated and other rejected replies, never text; (4) recalibrate the size tests to 3 input bytes and 2.25 reply characters per token, stating that the widest legal hypothesis candidate then does not fit; (5) lower the request cap from 10,000 to 7,500 bytes so docs/13's estimate holds. Raising Experiment's `max_tokens` is the alternative to (1); not recommended.
- **The approval is consumed.** Another run needs the fix, the full gate, a commit and push (each approved), a new `OWNER_RUN_ID` and token, preflight and new paid approval.
- **Step 8 (disable the entry point): pending owner report.** (Done; see below.)

### Step 8: entry point closed (owner-run, 2026-11-28)
- The owner pasted `owner:run closed` with the old token: **4 passed, 0 failed** (web health 200 paused; `preflight`, `run`, `cancel` 404 and empty). The deletion of the two variables in Vercel was not separately stated or verified, and a 404 does not prove it.
- Checked by request at 13:14 local: web health 200 paused, target health 200, `/api/owner-run` without a token 404 empty.

### Read-only gateway key query (owner-run, reviewed 2026-11-28)
`pnpm.cmd smoke:gateway-info` (GET only). Its private lines and exact values stay with the owner; **no spend, balance or price figure is recorded here.**
- The key route answered. Gateway-reported expiry agrees with the organizer's "about 29 December 2026"; the exact time is the owner's. Request limit 60 per minute (the ledger holds 45); no token-per-minute limit or budget reset reported; exactly the two approved aliases.
- All three pricing routes answered but gave **no usable base input and output rate** for either alias. Some other price fields were present; base rates were not derived from them. Enforcement therefore stays conservative-call-cap, and call limits do not guarantee a spending limit.
- These are the gateway's own figures, not reconciled with organizer billing.

### Reply-limit fix after live run 1 (2026-11-28, local only; approved; not committed or deployed)
No gateway request, hosted Redis command, deployment or paid call. No output cap or contract limit was raised, and **no ledger script changed**, so the real-Redis result still applies.
1. Experiment is asked for at most 8 inputs and Adversarial for 10; a complete reply with up to 12 is still accepted.
2. All prompts ask for one minified object and a purpose of at most 60 characters; Hypothesis for few rules, at most 5 cited IDs and 1 limitation. After a cut-off, a batch role is asked for at most half as many inputs, and Hypothesis for one small candidate with at most 3 IDs and no limitation.
3. A rejected or cut-off completion keeps its length and opening kind (never text); `owner:run` prints them.
4. Size tests now assume 3 request bytes per input token and 2.25 reply characters per output token (from live run 1: three Haiku inputs, one accepted reply assumed minified; **not established for Sonnet or large contexts**). The requested batches fit with at least 10% spare; 12 widest inputs exceed Experiment's cap; a candidate with 6 discount and 2 surcharge rules fits. **Known limit: the widest legal model does not fit Hypothesis's 1,200 tokens.**
5. Request cap lowered from 10,000 to 7,500 bytes. The largest per-call token bound is now 8,956 (supersedes 11,456 and the 10,000-byte figures above). To keep a worst-case discovery context within it, option text shown to the model is cut at 16 characters instead of 20.

| Command (final code) | Result |
|---|---|
| frozen install, `lint`, `typecheck`, `build`, `verify:trace` | pass (three routes) |
| `test:unit` / `test:integration` | 496/496, 185/185 |
| `test:e2e` | 110/110 browser tests, 14/14 Playwright; offline loop requests 1,757-3,553 bytes |
| `audit --prod`, `secrets:test`, `secrets:tree`, `secrets:history`, whitespace | no known vulnerabilities; 16/16; 216 publishable files clean; history clean; clean |

**Not verified:** whether the real models follow the smaller requests or stay within any cap. Only a new approved run can show that. The earlier intermittent integration failure did not recur and is still unexplained.

### Fix push (owner-approved, 2026-11-28)
Supersedes the "not pushed" and "not deployed" notes about the fix.
- Before it: approved push URL; repository public, user-owned, not a fork (public API); remote `main` at `2fd9d0e`, local one commit ahead with a clean tree. The pre-push history scan passed; remote `main` then matched `38a8f001c9e1d30a2402d915b622f690ab2d324e`.
- `ci` run 46125911758 and `secret-scan` run 46125911759 succeeded; both jobs had no unsuccessful step (18 and 10 steps). CI logs were not read. Vercel reported both deployments completed.
- By request at 13:30 local: web health 200 paused; target health 200, `/spike` and `/editor` 200; `/api/owner-run` POST for all three actions, without a token and with a made-up one, 404 empty; three web and three target diagnostic endpoints 404 empty.
- This shows the redeployed route loads and is closed, not that the fix works with a real model. No variable was set or read and no gateway or paid request was made.
- These records are not committed.

### Preflight for run 2 (owner-run, owner-reported, 2026-11-28)
- The owner pasted `owner:run preflight`, made after the fix push: **9/9 PASS, READY, no completion requested**; controls seen: 4 fields, 1 action, 1 output. The pasted output held no token or URL. The run time was not reported, and the automated session did not run it or read any variable.
- `approvalUnused` and `envelopeFits` passing mean the configured run ID has no claim or run record and a 12-call development envelope fits. Whether the challenge is the earlier one or new was not reported.
- It exercises none of the fix: no completion is requested. The entry point is now enabled.

### Live run 2 (owner-approved and owner-run, 2026-11-28): PARTIAL, `NOT_JSON`. G2 NOT passed
**Source:** the owner's pasted output and the shareable evidence file (read in part: report, dispatches and the first events; costs withheld). The private cost file was not opened; no Vercel log or variable was read. Run ID `5d87a43e-5f22-4904-b9c8-9e6dabe331c3`, deployment of `38a8f00`.

| Call | Alias | Request bytes | Prompt / completion / total | Latency | Result |
|---|---|---|---|---|---|
| discovery | `claude-haiku` | 2265 | 762 / 97 / 859 | 822 ms | accepted |
| experiment | `claude-haiku` | 1757 | 575 / 500 / 1075 | 2435 ms | cut off; 691 chars, began `{` |
| experiment, the one repair | `claude-haiku` | 1967 | 651 / 174 / 825 | 1030 ms | accepted; 4 inputs |
| hypothesis | `claude-sonnet-5-5` | 2828 | 1036 / 413 / 1449 | 3089 ms | `NOT_JSON`; finished normally; 981 chars, began with other text |

- 4 paid dispatches, 4,208 reported tokens, usage complete; 14.1 s; finalize `OK`. **4 real training observations through the UI** from the Experiment decision. No candidate, challenge, frozen model or holdout.
- G2: item 1 and 4a, 4b and the hosted check are shown; items 2, 3 and 4c are not.
- **Shown:** the cut-off repair asked for fewer inputs and the reply fit; a real agent-chosen batch ran through the browser; the Sonnet call went through the ledger.
- **Finding, cause unproven:** 691 visible characters used all 500 tokens (1.38 per token), while the accepted repair was about 2.6. About 235 tokens are not explained by the text. Reasoning tokens counted in the completion would explain it, but they were not recorded in this run.
- **Finding:** the Hypothesis reply held other text before any JSON object, or no object; which of these was not recorded. docs/04 forbids extracting an object from surrounding text, so it was correctly refused. The run's only repair was already spent.
- Blind-test note: reading the evidence showed the automated session some observed prices from the owner's challenge. None was put into a prompt, test or code. A fresh challenge is recommended for the next run.
- **Step 8 not done, by owner decision:** the owner will leave the `OWNER_RUN_*` values in place for now. This departs from the plan. By the ledger's one-time claim this run ID cannot be admitted again, so no further paid dispatch is possible through the route with these values; a holder of the token could still call `preflight` (model list, browser inspection of a challenge on the target origin) and `cancel`. Checked by request at 13:41 local: web health 200 paused; the route 404 empty without a token. **Closing it remains required** at the end of testing and before release.

### Fix after live run 2 (2026-11-28, local only; not committed or deployed)
The owner asked for needed fixes. No limit, output cap, contract, parsing rule or ledger script changed; no gateway, hosted Redis or paid request.
- Prompts require the first character `{` and the last `}`, with no explanation before or after, and every user message ends with that instruction. Experiment is now asked for 6 inputs (was 8).
- Diagnostics: reported reasoning tokens are recorded (never added to totals) and printed by `owner:run`; a rejected reply's outline now has the first-brace position and whether it ends with `}`. Still no reply text.
- A permanent offline test reproduces run 2's call sequence with invented text of the same shapes; before the fix it failed only on the two new outline fields. It also pins that an object after prose is still refused.
- **Known limit:** a typical 6-input batch leaves room for the unexplained 235 tokens; six widest inputs at 2.25 characters per token do not.

| Command (final code) | Result |
|---|---|
| frozen install, `lint`, `typecheck`, `build`, `verify:trace` | pass (three routes) |
| `test:unit` / `test:integration` | 499/499, 186/186 |
| `test:e2e` | 110/110 browser tests, 14/14 Playwright |
| `audit --prod`, `secrets:test`, `secrets:tree`, `secrets:history`, whitespace | no known vulnerabilities; 16/16; 216 publishable files clean; history clean; clean |

- **Not verified:** whether either real model now complies. Only a new approved run can show it.
- **Repair policy (owner-approved 2026-11-28; was an open decision):** one repair per decision step and at most 2 per run, within the same 12 dispatches and 40,000 tokens; docs/04 and docs/13 now say so. This supersedes "at most one repair per run" above. In addition, the optional extra Experiment step is repaired only while a revision and a further challenge still fit. Which failures may be repaired is unchanged, and nothing is retried after a transport failure. Tests cover two repairs and no third, one per step, and that guard; the earlier one-per-run test was replaced to match. The live-run-2 reproduction now shows Hypothesis getting its own repair, both when it fails and when it complies. Final code: lint, typecheck, build and `verify:trace` pass; unit 499/499, integration 189/189; browser 110/110, Playwright 14/14; audit, secret checks (16/16, 216 files, history) and whitespace clean.
- Development calls charged by the two runs: 7 by the ledger's rules (3 + 4; counters not read), besides the two Phase 0 smoke calls already allowed for.

### Second fix push (owner-approved, 2026-11-28)
Supersedes the "not pushed" and "not deployed" notes about the run 2 fix and repair policy.
- Before it: approved push URL; repository public, user-owned, not a fork (public API); remote `main` at `38a8f00`, local one commit ahead with a clean tree. The pre-push history scan passed; remote `main` then matched `86912ea968b23c4e8d01d12838ef52f9180f0697`.
- `ci` run 46128548259 and `secret-scan` run 46128548265 succeeded; both jobs had no unsuccessful step (18 and 10 steps). CI logs were not read. Vercel reported both deployments completed.
- By request at 14:05 local: web health 200 paused; target health 200, `/spike` and `/editor` 200; `/api/owner-run` POST for all three actions, without a token and with a made-up one, 404 empty; three web and three target diagnostic endpoints 404 empty.
- The `OWNER_RUN_*` values were left in place by the owner (not read or verified), so the entry point should be treated as enabled for the token holder. No gateway or paid request was made.
- These records are not committed.

### Preflight for run 3 (owner-run, owner-reported, 2026-11-28)
- First attempt: **NOT READY**, only `approvalUnused` failed (8/9 passed): the configured run ID already had a claim or run record. No completion was requested and nothing was consumed. The reason the old ID was in effect was not reported.
- Second attempt, after the owner corrected it: **9/9 PASS, READY**; controls seen: 4 fields, 1 action, 1 output. Neither pasted output held a token or URL, and run times were not reported. Whether a fresh challenge was used was not reported.
- This is a real-Redis sign that a used one-time ID is reported as used. It exercises none of the reply fix.
- **Run 3 approval:** the owner then chose "Checked, approve run" (private balance check; value not shared). One run only. Its result is not yet reported. (Reported: see "G2: PASSED".)

## G2: PASSED (2026-11-28, live run 3, deployment of `86912ea`)
G2 (docs/09, TASKS): a real agent-selected batch, a valid model, real adversarial feedback, and verified essential stages and usage. All are shown by one hosted run. **This is one run on one synthetic challenge: not a benchmark, not proof that the model equals the target, and not permission for public paid use.**

**Sources.** Owner-run and owner-reported: the approval, the run and its printed output. Checked by the automated session from the **shareable evidence file** (costs withheld; the private cost file was not opened): a temporary check, deleted after one run, recomputed results with this repository's contracts, evaluator, hash and sampler. That is not a second implementation, and the evidence was produced by the deployed app itself. The target was not re-queried; ledger counters, Vercel logs and variables were not read.

**Checks that passed:** all 104 events match the run-event contract in order, none dropped, one final `run_ended`; the verification summary matches its contract; all 9 dispatches had the assigned alias, a unique correlation ID, complete usage and settlement `OK`, with sums equal to 15,706; requests within 7,500 bytes and every held token bound above real usage; each accepted call has one matching agent decision; every training observation follows an agent batch decision; one freeze, no agent decision or training after it, all holdout after it; holdout inputs distinct and never a training input; **the recorded seed reproduces the same 30 holdout inputs in order**; the frozen hash, all 30 predictions and the summary recompute as reported; the frozen model matches 24/24 training observations; all 6 counterexamples are real adversarial observations that differ from the refuted candidate's recomputed prediction; a Hypothesis decision follows them; the file holds no challenge path or target address.

| Item | Result |
|---|---|
| Run | `80811c03-3580-4354-ab57-141c2e155dd4`, first event 09:12:58 UTC; `COMPLETE`, no error or cut-off; finalize `OK`; 46.1 s of the 180 s |
| Calls | **9** of 12, 2 of them repairs; **15,706** of 40,000 reported tokens; reasoning tokens reported 0 on every call shown |
| Aliases | discovery and experiment `claude-haiku`; hypothesis and adversarial `claude-sonnet-5-5` |
| Sequence | discovery, experiment, hypothesis, adversarial (round 1); experiment (cut off, repaired); hypothesis; adversarial (cut off, repaired) (round 2) |
| Target | 24 training attempts of 70 (15 of them fresh adversarial probes) and 30 holdout of 30; 54 total |
| Learning | 2 candidates; round 1 challenge: 10 new probes, **6 counterexamples**; **1 revision**, training fit 12/19 to 19/19 on the same evidence; round 2 challenge: 5 new probes, no mismatch |
| Frozen model | hash `e3a722b8b8abc317601953ef98b7ad07ea20a7579b94c87dd987186fea3d96bb` (rules not recorded here) |
| Holdout | **30/30 exact, accuracy 1.0**; attempted 30, valid 30, target errors 0, missing 0; all 8 category combinations; 16 stratified, 8 boundary, 6 uniform |
| Cost | Every call carried the gateway cost header (evidence cost source `provider`). Amounts stay in the owner's private file; **not reconciled with organizer billing** |

**Reliability concerns, open (relevant before any further paid use and before judging):**
- 2 of 9 calls were cut off. **Both repairs the run allows were used**; one more unusable reply would have ended inference.
- The cut-off Experiment reply held only 102 characters yet used all 500 output tokens, with 0 reasoning tokens reported. Those output tokens are **unexplained**; the earlier reasoning-token idea is not supported by what the gateway reports. The reply-size model in the tests does not predict this.
- The cut-off Adversarial reply used 650 tokens for 821 characters. The accepted round-2 Hypothesis reply used 1,166 of 1,200 tokens (97%): little room for a larger model.
- Request bytes per input token were 2.61-3.09, so 3 is not conservative for every call; the bytes + 256 reservation bound held.
- Success took three runs. Runs 1 and 2 are recorded above; each failure was reproduced offline as far as its saved diagnostics allowed before the next approved run. Paid dispatches over the three: 3 + 4 + 9 = 16 development calls charged by the ledger's rules.
- Whether run 3 used a fresh challenge was not reported. The automated session had seen some observed prices of an earlier challenge and put none into prompts, tests or code.

**Completion gate on `86912ea`** (only this file changed in the tree): frozen install, lint, typecheck, build and `verify:trace` (three routes) pass; unit 499/499; integration 189/189; browser 110/110; Playwright 14/14; `audit --prod` no known vulnerabilities; secret protection 16/16, 216 publishable files and history clean; whitespace clean. The earlier one-time integration failure did not recur and remains unexplained.

**Still open for Phase 3:** step 8. The owner has kept the `OWNER_RUN_*` values; the used run ID cannot start another paid run, but the token holder can still call `preflight` and `cancel`. The entry point must be disabled and `closed` passed. **Not done, by design:** durable evidence (it exists only in the owner's local file), manual comparison and export, the route duration limit as a Phase 4 item, cost reconciliation, independent security and budget testing, and removal of all temporary code before release. `RUNS_PAUSED` stays true.

## Phase 3 step 8: close-out (owner-reported, 2026-11-28)
- After the G2 records push the owner was asked to run `owner:run closed` with the current token and to delete both `OWNER_RUN_*` variables, and replied **"rest is done"**. Recorded as the owner's report that both are done. **No `closed` output was supplied** for this final check, and the automated session read no variable.
- This supersedes the notes saying the entry point is still enabled or step 8 is open. The temporary code itself remains deployed (closed without the variables) and is still on the release removal list.

## Phase 2 records push (supplied by the owner from the previous session)
Not re-checked in the Phase 3 session, apart from local `main` being at `1b79cf0` with a clean tree at its start.
- `1b79cf0` was pushed. `ci` run 46065424234 and `secret-scan` run 46065424102 succeeded.
- Both deployments completed. Web health 200 paused; target health 200.
- All six diagnostic endpoints returned 404 without a token.

## Phase 3 checkpoint A (2026-11-28, Windows 11, local only; nothing committed, pushed or deployed)
Gateway adapter and financial protection, **offline only**. No gateway request, hosted Redis command, paid call, deployment or download. G2 not attempted. P3.1 is **not** complete: structured decision parsing and the JSON fallback come with the agents (checkpoint B), and the ledger scripts have never run on real Redis.

### Built
- Adapter (`infrastructure/model/litellm-gateway.ts`): needs a redeemable permit; server-built request (alias and `max_tokens` by role); no SDK retry, SDK logging off, redirects refused; own 25 s timeout covering the body; correlation ID (= reservation ID) and latency; reads the raw reply, so usage, finish reason and cost header survive empty, truncated, filtered and malformed replies; a truncated reply is a failure; failures carry codes only. Cancellation and run deadline are told apart from the request timeout. Missing usage keeps a usable reply, flagged `usageComplete: false`.
- Paid ledger (`redis/run-ledger.ts`, `run-ledger-scripts.ts`, `ports/budget.ts`): admission charges the whole run envelope and takes one fenced lease; each reservation draws from it atomically (lease, pause, state, cancel, Redis-clock deadline, duplicate, run calls, tokens and cost, phase and global caps, rolling RPM). A permit object is minted only after `OK` and is redeemable once; copies are refused. Settlement applies once; unknown usage stays charged; token overage halts the run; cost overage also sets the Redis pause flag. Only the live lease holder can finalize, once, returning never-reserved calls only. An expired or unfinished run keeps its envelope. No reset operation exists.
- `config/paid-policy.ts` (no policy while paused, on previews, or with missing caps or rates; 12 calls, 40,000 tokens, 45 RPM, 180 s at most) and `application/budgeted-model.ts` (reserve, dispatch once, settle; sequential; no retry).
- Token bound held per call: request bytes + 256 + `max_tokens`. The 256 framing margin is an **assumption**.
- The Phase 0 prototype ledger is unchanged in behaviour for the diagnostic probes and now refuses `rz:v2:` prefixes. No route uses the new adapter or ledger.
- Tests: `gateway.test.ts` was rewritten for the new permit and raw-reply interfaces; its earlier cases are kept. `ledger.test.ts` is unchanged.

### Commands (final code)
| Command | Result |
|---|---|
| `pnpm.cmd install --frozen-lockfile`, `lint`, `typecheck`, `build` | pass |
| `test:unit` / `test:integration` | 414/414, 93/93 |
| `verify:trace` | both browser routes OK, 271 files rebuilt and 4 Chromium archives each |
| `test:e2e` | pass; browser project also rerun alone: 109/109; 13/13 Playwright |
| `audit --prod`, `secrets:test`, `secrets:tree`, `secrets:history` | no known vulnerabilities; 15/15; 192 publishable files clean; history clean |
| `git diff --check` and a whitespace check of untracked files | clean |

- `tests/live/ledger-verification.ts`: 23/23 checks on the **ioredis-mock emulation**. A temporary mutation test (deleted after one run) removed, one at a time, the duplicate, pause, lease, deadline, settle-once, finalize-ownership, token-cap and envelope-charge rules; the verification failed all 8 times. This says nothing about Upstash.
- Incident: a shell `cd` into the installed `openai` package made a `pnpm.cmd test` run from there, which added 27 lines of pnpm package-manager metadata (`@pnpm/exe`) to `pnpm-lock.yaml`. The file was restored to `HEAD`; the tree then stayed clean through baseline runs (381/381, 64/64).

### Awaiting owner approval 1: pause handling (not built)
- Today: `RUNS_PAUSED=true` yields no paid policy; there is no exception. The Redis flag `rz:v2:<namespace>:paused` is checked inside both admission and reservation, and no argument skips it.
- Proposal: a separate `ownerRunPolicy` used only by the temporary entry point, removing exactly the `RUNS_PAUSED` blocker. Refused on previews, with `BUDGET_PHASE=judging`, or with any other blocker. The entry point is absent unless two temporary Production variables are set (an owner-generated run ID and a 32+ character token). The run ID is the ledger run ID, and admission atomically writes a **non-expiring** claim key for it, so it is admitted at most once even if the run fails. Redis pause, lease, caps, tokens, rate, deadline and cancellation checks are unchanged. Another run needs a new ID and new approval.

### Awaiting owner approval 2: real-Redis verification (not run)
- Owner runs: `pnpm.cmd test:redis:live apps/web/tests/live/run-ledger.test.ts` (reads storage settings from the ignored `apps/web/.env.local`).
- Writes only under `rz:verify:<random>:` (a guard rejects other keys; the scripts touch only passed keys); keys expire within 600 s. It reads the contest budget hash before and after and prints only whether it is unchanged. Output is check names and booleans. Pass: 23/23, all keys under the prefix, contest counters unchanged.
- Limits: contention is parallel REST calls from one process, not from separate Vercel instances.
- If the pause claim is approved, it is built and added to this verification **first**, so one run covers the final Lua.

### Unverified and open
- All new Lua on real Redis; everything against the real gateway; the cost header name `x-litellm-response-cost` (Phase 0 recorded that cost headers exist, not their names); the framing margin; the new code in a deployed bundle.
- Permit enforcement is within one process and relies on production wiring passing the ledger as redeemer. Redis reservation IDs are what is durable.
- Each admission charges 12 calls. Runs that cannot finalize keep them: with a development cap of 58, four such runs leave too little for another.
- Calls with unknown usage keep their full bound (up to about 11,456 tokens), so a few can exhaust 40,000.
- `pnpm smoke:gateway` (Phase 0) still dispatches outside the ledger. Do not run it; removal to be decided. (Superseded: removed in checkpoint C step 1.)

## Owner exception built (2026-11-28, local only; supersedes the two "Awaiting owner approval" subsections above)
The owner approved both checkpoint A proposals. That approval covered building the exception and its check offline: no real-Redis run, commit, deployment or paid call. **No hosted Redis command has been run.**
- `parseOwnerRunEnv` (`OWNER_RUN_ID`: lowercase UUID; `OWNER_RUN_TOKEN`: 32-256 URL-safe characters; absent on any `VERCEL_ENV` other than production) and `ownerRunPolicy`. It removes only the `RUNS_PAUSED` blocker, and refuses an unpaused deployment, the judging phase or any other blocker. **No entry point or route uses it**; token comparison belongs to that entry point (checkpoint C).
- The policy carries the approved run ID. `openPaidRun` refuses any other ID and requires a one-time admission. Admission writes the claim `rz:v2:<namespace>:owner-run:<id>` with no expiry, only on success. A refused admission leaves the approval usable; a successful one consumes it even if the run fails or its reply is lost.
- Secret scanning: `OWNER_RUN_TOKEN` added to the assignment rule, with a synthetic blocking case.
- The verification now has 28 checks (23 plus 5 for one-time admission and pause).

| Command (this code) | Result |
|---|---|
| frozen install, `lint`, `typecheck`, `build` | pass |
| `test:unit` / `test:integration` | 421/421, 95/95 |
| `verify:trace` / `test:e2e` | both routes OK / 109/109 browser tests, 13/13 Playwright |
| `audit --prod`, `secrets:test`, `secrets:tree`, `secrets:history`, `git diff --check` | no known vulnerabilities; 16/16; 192 publishable files clean; history clean; clean |

- Test correction: the new no-expiry check first failed on the **unchanged** scripts in the emulation (probably how its Lua formats `tostring`), so the first claim mutation run was not valid evidence. The script now returns the number. The repeated temporary mutation run (deleted afterwards) had a passing unchanged control, and all 7 mutations (four claim rules, duplicate, deadline, token cap) failed the intended check.
- **Ready for the owner-run real-Redis verification:** `pnpm.cmd test:redis:live apps/web/tests/live/run-ledger.test.ts`. Pass: 28/28, every test key under `rz:verify:`, contest counters unchanged. Correction to the proposal above: test keys get a 600 s expiry at the end of the run (also after a failed check); if the process is killed first, some can remain without one, still only under `rz:verify:`.
- Temporary, added to the release removal list: the owner exception (`parseOwnerRunEnv`, `ownerRunPolicy`, the `OWNER_RUN_*` variables) and the entry point once built.

## Real-Redis ledger verification: PASS (owner-run, owner-reported, 2026-11-28)
- First attempt stopped before connecting (`Missing or invalid: UPSTASH_REDIS_REST_TOKEN, UPSTASH_REDIS_REST_URL` from the local env file). No Redis command was sent.
- Second attempt: the owner pasted the totals only: **1 test file passed, 1/1 test, 36.08 s**. The automated session did not run it.
- The test asserts that every verification check passed and that the contest budget hash was equal before and after, so both follow from the pass; with the code at that point the verification has 28 checks, and its guard rejects any key outside `rz:verify:`. The per-check and summary lines were not supplied. Which database the local settings point to was not reported.
- Covers the ledger Lua only, with concurrent requests from one local process, not separate Vercel instances. A later change to any ledger script needs a new run.

## Phase 3 checkpoint B (2026-11-28, Windows 11, local only; **approved by the owner 2026-11-28**; nothing committed, pushed or deployed)
The approval does not cover building the paid entry point, any commit, push or deployment, or a paid call. Next: the checkpoint C live-test plan, then stop.

Agents, orchestration, freeze and holdout, **offline only with scripted model replies**. No gateway request, paid call, deployment or download. This is **not** G2 evidence: no real model has made any decision.

### Built
- `agents/`: four role prompts (grammar and domain only, placeholders for values, no example model), the strict one-object JSON envelope with a single optional fence, per-role allowed actions (the five unimplemented contract actions are refused), evidence aliases mapped to real IDs before contract validation (only aliases actually shown are accepted), and deterministic context building that drops rows, then the second candidate, and never raises the 10,000-byte limit. No contract changed.
- `application/agent-session.ts`: budget check before dispatch; at most one repair per run (malformed, schema-invalid, unknown reference, semantically invalid, truncated or empty); no retry after a transport failure or an unauthorized action; per-dispatch record with correlation ID. Unknown usage makes totals unknown.
- `application/orchestrator.ts` (no HTTP or UI; model, browser factory, clock, cancellation, event recorder, seed and lower-only limits are injected): discovery, collection, up to 3 rounds of inference and challenge, optional exploration only while a revision and further challenge still fit (planning estimate), freeze, verification, honest terminal status. A cached input is never a new probe. `COMPLETE` needs a fresh adversarial probe, at least 20 successful holdout comparisons and inference that was not cut off. After `TARGET_BLOCKED` or `TARGET_RATE_LIMITED` no new session is opened. It does not finalize the paid run: its caller must.
- `domain/pricing/holdout.ts` (seeded stratified, boundary and uniform sampling), `application/verifier.ts` (fresh session, same form required, no model port, seed read after the freeze), `domain/run/` and `application/run-events.ts` (Zod forms of the event and verification contracts; bounded in-memory log, **not durable**).
- `AttemptBudget` now caps holdout at 30 attempts, retries included, even when exploration left attempts unused. Existing tests are unchanged and pass.
- No agent or orchestration file names LegacyMart or its labels (checked by test). No new route, so nothing here is in a deployed bundle or `verify:trace`.

### Evidence
- Key offline test (`tests/browser/orchestration.test.ts`), real Chromium against the **test-only second form**, with scripted replies computed from the request text, the real adapter, ledger Lua on the **emulation**, tools, evaluator and verifier: first model 5/5 on its training rows; challenge gave 2 real mismatches of 500 cents; both reached the next hypothesis request; the revision fit all training rows; second challenge found none; holdout 30/30 in a separate browser, no training input repeated; 7 scripted calls, 11 training attempts. It used 2 of 3 rounds.
- Sizes: requests in that run were 1,679-3,474 bytes. Worst-case contexts for all roles fit 10,000 bytes (at most 2,500 **estimated** tokens at 4 bytes each). Worst-case replies fit `max_tokens` only at an **assumed** 3 bytes per token: one widest hypothesis candidate uses over 80% of 1,200 and three do not fit. No tokenizer or real usage was measured. Twelve maximum-size calls would exceed 40,000 tokens, so the token cap can end a run first.
- A discovery snapshot with 8 long actions and 8 long outputs cannot fit and ends without a call; the browser adapter returns at most 1 of each, which does fit.
- Temporary mutations (restored, hashes checked): hiding counterexamples from the context, counting cached answers as new probes, and letting holdout reuse training inputs each made a test fail.
- Found by tests and fixed: after a target block during a challenge, the first orchestrator verified in a new session and reported `COMPLETE`.

| Command (final production code) | Result |
|---|---|
| frozen install, `typecheck`, `build`, `verify:trace` | pass |
| `lint` | first failed on five redundant conversions in a new test file; passes after that test-only fix |
| `test:unit` / `test:integration` | 487/487; 139/139 (see the intermittent failure below) |
| `test:e2e` | 110/110 browser tests, 13/13 Playwright; the key test rerun alone after the lint fix: pass |
| `audit --prod`, `secrets:test`, `secrets:tree`, `secrets:history`, whitespace | no known vulnerabilities; 16/16; 210 publishable files clean; history clean; clean |

### Intermittent failure: one, unexplained, still open
- One `test:integration` run on the final code reported **1 failed, 138 passed**, directly after `lint` and `typecheck`. Only the totals were captured, so the failing test is **unknown**.
- It did not recur in 90 later runs: 6 and then 40 in sequence, 36 under load (6 in parallel) and 8 repeating the same command chain. Nothing was changed to address it.
- Unproven suspicion: the ledger verification's 1.5 s lease and deadline windows are timing-sensitive. If it recurs, keep the full log first.

### Limitations and open
- The orchestrator never repeats a training input, so a nondeterministic target is only detected if an input happens to be observed twice. docs/05 asks for selected repeats; not built.
- No ledger script changed after the owner's real-Redis run, so that result still applies.
- The holdout seed source, the paid wiring and the run entry point do not exist yet (checkpoint C).

## Phase 3 checkpoint C, step 1: built offline (2026-11-28; not committed or deployed)
The owner approved the plan below, **step 1 only**, including the safe failure details and removing the old paid smoke script. No commit, push, deployment, hosted Redis command, gateway request or paid call was made.

- `POST /api/owner-run` (`app/api/owner-run/`, `infrastructure/owner-run/`): `preflight`, `run`, `cancel`, as planned. The route uses only the production dependencies. Differences from the plan: the policy check also fails if the run is no longer than the 45 s verification reserve (before admission, so the approval is not consumed); a report containing the challenge token, owner token or a credential is withheld whole (`LEAK_GUARD`); only POST is gated, so other methods get the framework's own refusal.
- `pnpm.cmd owner:run <preflight|run|cancel|closed>` (`scripts/smoke/owner-run.mjs`): hidden input; piped input and other origins only for a localhost rehearsal; `run` needs `RUN` typed; shareable file with costs replaced by `withheld` plus a private cost file, both outside the repository; prints the G2 evidence checks, never a gate decision.
- Rejected replies keep length, opening kind and up to 8 schema paths with fixed codes; unknown property names become `?`.
- Removed `scripts/smoke/gateway.mjs` and `smoke:gateway`; docs/15 and docs/10 updated.
- `next.config.ts` traces the browser files for the route and `verify:trace` checks it.

| Command (final code) | Result |
|---|---|
| frozen install, `lint`, `typecheck`, `build` | pass (a first build failed on a type error in the new test, fixed in the test) |
| `test:unit` / `test:integration` | 489/489, 183/183 |
| `verify:trace` | three routes OK; `owner-run`: 274 files rebuilt, 4 Chromium archives |
| `test:e2e` | 110/110 browser tests, 14/14 Playwright, including: the built route answers 404 and empty by default |
| `audit --prod`, `secrets:test`, `secrets:tree`, `secrets:history`, whitespace | no known vulnerabilities; 16/16; 215 publishable files clean; history clean; clean |

**Not verified:** the route open in a built or deployed app (only its closed state ran in the built app; open behaviour was tested by calling the handler); the preflight's plain reads on Upstash; `/models` through the adapter from Vercel; the script's **hidden input in a real terminal** (tests pipe input); abort on disconnect. In step 3, also run `pnpm.cmd owner:run closed` with a throwaway 43-character value: it exercises the terminal input with nothing secret and confirms the route is closed.

Owner commands for step 4 (own Windows PowerShell window; neither value goes into chat):
- Run ID: `[guid]::NewGuid().ToString() | Set-Clipboard`
- Token, to the clipboard without printing: `$b = New-Object byte[] 32; $r = [System.Security.Cryptography.RandomNumberGenerator]::Create(); $r.GetBytes($b); $r.Dispose(); [Convert]::ToBase64String($b).TrimEnd('=').Replace('+','-').Replace('/','_') | Set-Clipboard`

Keep the token privately until `closed` has passed.

## Phase 3 checkpoint C: live-test plan (2026-11-28; approved; step 1 built, see above)

### One hosted run
On the deployed `rulezero-web` (Production, paused, development phase): it covers both the Vercel gateway requirement and G2. Temporary route `POST /api/owner-run` (Node, `maxDuration` 300, application deadline 180 s, of which 45 s is kept for verification, lease 360 s).

| Limit | Value |
|---|---|
| Paid dispatches | at most 12, repair included; 45 per rolling minute; no retry |
| Models / `max_tokens` | discovery and experiment `claude-haiku` 500; hypothesis `claude-sonnet-5-5` 1200; adversarial `claude-sonnet-5-5` 650 |
| Tokens | 40,000 reported; held per call before dispatch: bytes + 256 + `max_tokens` (at most 11,456); request at most 10,000 bytes; gateway timeout 25 s |
| Rounds, batch | 3, 12 |
| Target | 100 attempts: at most 70 non-holdout, 30 holdout including retries |
| Spending | conservative-call-cap: **call and token limits do not guarantee a spending limit**; cost is unknown to the ledger. One reply can pass the token allowance before the run halts |
| Reservation | admission charges 12 of the 58 development calls under a one-time claim; each dispatch is reserved from them; finalize returns unreserved calls. A crash or lost lease keeps all 12 |

### Entry point (to build, offline)
- 404 with an empty body unless `parseOwnerRunEnv` succeeds, runs are paused and the bearer token matches (constant-time comparison). Body at most 16 KiB, strict schema, `cache-control: no-store`. `SPIKE_TOKEN` stays unset.
- `preflight`: **no completion and no claim consumed.** Reports booleans and blocker names only: policy builds; `/models` through the adapter's client lists both aliases; Redis pause flag clear, no active lease, approval unused, a 12-call envelope fits (plain reads, no new Lua, no counter values); browser launches and inspects the supplied challenge (control counts only, so a target or Chromium fault does not waste the run).
- `run`: `ownerRunPolicy` (run ID = `OWNER_RUN_ID`), paid ledger, gateway, orchestrator, server random holdout seed; `finalize` in `finally`. A second request is refused by the claim.
- `cancel`: `ledger.cancel(runId)`. It refuses later reservations; a call in flight finishes and verification may still run. The hard stop is the owner setting `rz:v2:<namespace>:paused` to `1` in Upstash. Abort on client disconnect on Vercel is **unverified** and not relied on.
- Logs: one line per action with outcome, duration and counts. No body, URL, token, cost or reply text.
- Build output tracing: same browser entries as the other browser routes; add the route to `verify:trace` (no sources, tests or env files). Added to the release removal list.
- Proposed with it: for a rejected reply, keep only its length, whether it began with `{` or a fence, and the failing schema paths limited to known field names (never reply text or unknown keys). Without this a real parse failure cannot be reproduced offline.
- Offline tests: gate closed by default and on preview; wrong or missing token; strict body; preflight dispatches no completion and consumes nothing; duplicate run refused; finalize after failure; no URL or token in any response or log.

### Challenge, evidence and privacy
- Blind: after the deployment is verified, the owner creates a fresh challenge with **custom** settings on the target editor (no preset), notes them privately and does not share them. The link expires after 24 h. Nobody reads target logs unfiltered, and the automated session never opens the editor or configuration.
- Owner script `pnpm.cmd owner:run <preflight|run|cancel|closed>`, run in a **separate** Windows PowerShell window outside the Claude app. It asks for the token and challenge URL with hidden input, never prints or stores them, and checks that no reply contains the challenge token before writing anything.
- It writes two files under `%USERPROFILE%\rulezero-private\`, outside the repository: a shareable evidence file (decisions, aliases, correlation IDs, tool outcomes, usage tokens, timings, candidates and rankings, counterexamples, revisions, frozen model and hash, holdout results, events) and a private file with gateway-reported cost figures. It prints a summary without cost values. The client waits up to 300 s. If the response is lost, the evidence is lost (not durable until Phase 4); ledger counts and the one-line log remain.
- Spending record (private): note the balance source and figure before and after; add the per-dispatch costs, labeled gateway-reported and unreconciled with billing. A missing cost means unknown (the header name is unverified).

### Success (G2), decided from the evidence of this one run
1. An Experiment decision from `claude-haiku` whose batch was observed through the UI.
2. A candidate that passed model validation and was scored by the evaluator.
3. An Adversarial decision whose probes included at least one fresh observation; its real mismatches, or none.
4. Verified stages and usage: discovery mapping made by the model; every dispatch with its assigned alias, correlation ID and reported usage (any unknown usage is stated and blocks "verified usage"); freeze; at least 20 successful holdout comparisons; the call went from Vercel through the ledger.

Accuracy is reported, not required; below 90% is labeled low match. A counterexample or revision is recorded only if it happens. The run may end `PARTIAL`: G2 then passes only if all four items are shown, and the cut-off is reported. **No second run** without an offline reproduction, a new run ID and token, and new approval.

### Risks known before spending
Real reply format and token length are unmeasured (one repair; the 1,200-token cap may truncate a large model). Real latency is unmeasured against about 135 s of inference time. The cost header name, the 256-token framing margin and cancellation on disconnect are unverified. The intermittent integration failure is unexplained. The new code has never run in a deployed bundle.

### Order, each step separately approved
1. Build the entry point and script offline, run the full gate. 2. Commit. 3. Push (redeploys both apps); verify CI, health 200 paused and the route 404. 4. Owner sets `OWNER_RUN_ID` and `OWNER_RUN_TOKEN` in web Production and redeploys. 5. Preflight. 6. Owner privately confirms the exact key expiry and remaining balance, creates the challenge, and approves the paid run. 7. One run. 8. Disable at once, also if it failed: owner deletes both variables and redeploys; `owner:run closed` must get 404 for all three actions with the **old** token, with health 200 paused (a 404 does not prove deletion); check the Redis pause flag. The claim key stays permanently by design.

Open for a decision: remove `scripts/smoke/gateway.mjs` and `smoke:gateway` in step 1, since they dispatch outside the ledger (recommended).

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
**2026-11-30, supersedes the heading and notes here:** 1 and 2 are met (P6.0, P6.0b); 5 is settled (see "G3: PASSED"). 3 and 4 (request flooding) are accepted by the owner, who chose to have no per-network limits; which firewall rules remain was not read by the developer. The text below is history.

**Phase 4 update:** blocker 1's code is removed from the working tree (not committed or deployed, so it still ships until a push). Owner-reported: the temporary variables are removed and target diagnostics are disabled. Blocker 2: implemented and tested offline only; it holds until the real-Redis run and review. **Added:** (3) no rate limit protects LegacyMart's public `create`, `random` and `calculate` endpoints from direct calls; (4) RuleZero's limits cannot stop a flood from draining the Redis command quota (each refusal costs commands) and there is no per-IP limit: a Vercel firewall rule or equivalent needs owner approval; (5) no hosted evidence exists for an executing run: held duration, progress, cancellation, reconciliation, freeze, holdout or compare, all impossible while paused without a pause exception that is not planned.

1. **Remove the diagnostic routes** `apps/web/app/api/spike/`, their gate (`parseSpikeEnv`, `spike-auth.ts`, `SPIKE_TOKEN`) and the tests that depend on them. Delete `SPIKE_TOKEN` from Vercel. Until then they stay disabled by default. **Phase 2 additions, same blocker:** web `app/api/spike/adapter/` and `src/server/infrastructure/browser/spike-adapter.ts` (with their output-tracing and `verify:trace` entries); target `app/api/diagnostics/` and `src/server/diagnostics.ts`; the `TARGET_DIAGNOSTICS` variable on the Vercel target project and in `.env.target.example`; `scripts/smoke/phase2.mjs`, `verify:phase2`, `e2e/phase2-diagnostics.spec.ts`, the setting in `playwright.config.ts`, and their tests. **Phase 3 additions, same blocker:** the owner pause exception (`parseOwnerRunEnv`, `ownerRunPolicy`, `OWNER_RUN_ID`, `OWNER_RUN_TOKEN` and their tests) and the temporary paid entry point built on it: `app/api/owner-run/`, `src/server/infrastructure/owner-run/`, its entries in `next.config.ts` and `verify:trace`, `scripts/smoke/owner-run.mjs`, `owner:run`, `tests/fakes/owner-run-harness.ts`, `tests/integration/owner-run.test.ts` and its test in `e2e/foundation.spec.ts`. The target `/spike` page and `/api/spike/calculate` were kept in Phase 1 (existing tests, `verify:g0` and the Phase 2 hosted browser checks need them); remove them with the rest.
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
**2026-11-30:** Phase 6 is complete; G3, G4 and G5 are passed by owner decision. Phase 7 starts when the owner asks. The notes below that say otherwise are history.

**Phases 5 and 5B are complete (see their close-outs); G3 is not passed.** Phase 6 may start when the owner asks, preferably in a new session; P6.0 and P6.0b block release. Open before judging: the intermittent browser failure, the pop-up setting, and no hosted check of anything that needs page script, the Generated code tab included. `RUNS_PAUSED` stays true. This supersedes the notes below, which are history.

*Before the push:* **Phase 5 is built, checked locally and committed locally (see "Phase 5"); it is not pushed.** Pushing (which deploys both apps) and any hosted check each need separate owner approval. `RUNS_PAUSED` stays true. Do not start Phase 6 until the owner asks. This supersedes the notes below, which are history.

**Phase 4 is closed (see "Phase 4 close-out"); G3 is not passed.** Phase 5 (frontend, against docs/17-api.md) may start when the owner asks for it, preferably in a new session. `RUNS_PAUSED` stays true: a run started from any new UI will be refused with `NOT_READY` until the owner decides otherwise. This supersedes the Phase 4 notes below.

**Owner decision on G3 ("Keep G3 open"):** G3 stays **not passed**. The missing hosted evidence of an executing run remains release blocker 5. No real run is planned or approved, no pause exception exists, `RUNS_PAUSED` stays true, and this decision does not approve a push or starting Phase 5. This supersedes "the owner reviews G3" below.

**Phase 4:** the real-Redis verification passed on its second run. Steps 1-4 of "Phase 4 checkpoint C" are done (see "Steps 3 and 4"); this note and the related status edits are not committed. Step 5 failed at H3 (see "Step 5"); the fix and its check are done and verified locally (see "Packaging fix"). It is pushed and deployed as `2335332`, the second hosted run passed 30/30, and the owner reports `budget` and `fence` unchanged (these notes are committed locally with owner approval, "Yes, commit", by the commit that adds this line; not pushed). Next: the owner reviews G3 and decides how to treat the missing hosted evidence of an executing run (see "Step 5, second hosted run"); pushing these notes, which would redeploy both apps, needs approval. `RUNS_PAUSED` stays true; do not start Phase 5. Push and hosted checks each need their own approval. Do not start Phase 5. `RUNS_PAUSED` stays true.

**Earlier note (history):** Phase 3 is complete (see "G2: PASSED" and "Phase 3 step 8"). The owner records spending privately. Committing and pushing the close-out records each need approval. **No further paid run is planned or approved.** Do not start Phase 4 until the owner asks. For Phase 4: full transactional persistence, settlement, fencing, reconciliation and the run route's duration limit. Before public paid use: reconcile gateway costs with organizer billing, and address the reply-limit reliability concerns recorded under "G2: PASSED". Before public release: independently test all security and budget gates. Before release: remove all diagnostic routes, the temporary entry point, their secrets and obsolete spike code. `RUNS_PAUSED` stays true.

## Superseded: next action after Phase 2 (history)
Phase 2 is complete. Committing these records and pushing them each need owner approval (a push redeploys both apps). Do not start Phase 3 until the owner asks.

For Phase 3: build on the typed tools in `apps/web/src/server/application/experiment-tools.ts` and advertise only implemented tools (boundary search and candidate disagreement are not built). Evidence is in memory only. No production route uses the experiment core yet; the run route needs the same browser output tracing and a `verify:trace` entry. Still required: a budget-protected LiteLLM call from Vercel and atomic reservation before any real dispatch; confirmation of exact key expiry and remaining balance before paid development; `RUNS_PAUSED` stays enabled. Later: atomic settlement, fencing and reconciliation (Phases 3-4), the run route's duration limit (Phase 4), cost reconciliation before public paid use, and removal of all diagnostic code and secrets before release.
