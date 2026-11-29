# 07 | UI/UX specification — an experimental intelligence console

## Design direction
Premium, restrained technical product. Dark navy canvas with soft slate panels, warm off-white text, teal evidence accent and amber uncertainty. Not a generic chatbot. Make the experiment itself the hero; avoid busy neon gradients, gratuitous animations, stock illustrations, oversized cards and dense AI prose. Use a polished wordmark (small abstract branching node + RuleZero), simple icons (Lucide), generous whitespace and consistent hierarchy. Default dark; optional light theme only after P0. No images needed. Make the app legible on a judge's laptop and phone.

### Design tokens (verify contrast in actual build)
| Token | Value |
|---|---|
| canvas / panel / raised | #0B1220 / #111C2D / #17263A |
| text / muted / border | #F1F5F9 / #A9B8CB / #34465E |
| primary / focus | #2DD4BF / #67E8F9 |
| warning / danger / info | #FBBF24 / #FDA4AF / #93C5FD |
| spacing | 4, 8, 12, 16, 24, 32, 48 px |
| radius | 8, 12, 16 px |
| typography | system sans (or bundled licensed Geist); tabular numerals; monospace for JSON/IDs |
| type scale | 12 caption, 14 body, 16 controls, 20 section, 28 heading, 40 hero |
Use primary fill with dark text, not white on teal. Use icons + text, not color alone. Avoid color-only heatmaps; include numbers and accessible table alternative. WCAG AA target (4.5:1 normal text), focus ring, keyboard reachability, reduced-motion CSS, visible labels, `aria-live=polite` for summarized stage changes (not every log), aria-busy on panels, 44px touch targets. Responsive layout: >=1200px left nav 208px / main / right activity 300px; 768–1199 two-column with collapsible activity; below 768 single column, tabs and scrollable data tables, no horizontal page overflow.

## Screen A — Landing / Lab (`/`)
Header: RuleZero mark, “How it works” anchored panel, small Live/Replay status based on actual configuration (never fake). Hero: “Discover what software actually does.” Subcopy: authorized running software -> experiments -> executable rules -> measured evidence. Primary CTA “Start blind challenge”; secondary “Explore sample target” (opens owned app). Three concise steps, limits and data policy. Show no invented stats or testimonials. CTA opens lab section with a link to generate a fresh target preset or custom challenge; never hardcode a token that expires before judging; user pastes approved URL. Mode chip `UI-only` or explicit `API-only fallback`. Preflight checks target format locally (server revalidates), budget summary, run button. No credential inputs. Show clear setup/busy/limit errors and link back to create challenge. Explain no login and only synthetic target. Include “What we can verify” with input constraints and limitations.

## Screen B — Run workspace (`/run/[id]`)
Top bar: target safe hostname/path, run mode, run ID copy, elapsed time, cancel action, terminal status. Progress rail: Discover -> Experiment -> Infer -> Challenge -> Verify. Highlight active stage; visited stages remain checked, revisits show round count; no fake % completion. Four metric cards: experiments attempted/limit, valid rules (candidate count vs rules explicit), counterexamples observed, holdout exact match (— until measured). Usage compact: model calls/limit, actual Haiku/Sonnet badges in agent events, reported tokens, cost with source or unavailable. No global remaining dollar display unless reliable; show run limits and public availability. Layout:
```
+---------------------------------------------------------------+
| RuleZero / Run 42       UI-only         Running       Cancel |
| Discover -- Experiment -- Infer -- Challenge -- Verify        |
| 23/100 tests | 4 candidate rules | 2 counterexamples | —      |
|---------------------------------------------------------------|
| Evidence / Models / Verification / Compare   | Agent timeline |
| [selected tab content]                       | 09:01 Discovery|
|                                              | 09:03 Experiment|
|                                              | 09:05 Mismatch |
+---------------------------------------------------------------+
```
Activity timeline: timestamp, role, action, short rationale summary, actual outcome, correlation ID; expandable sanitized details. Use distinct role icons but same restrained palette. Autoscroll only when near bottom; pause button for reading. Announce stage transitions only. Empty state explains what's next. Poll independently of held-open execute request; reconnect banner, last update, safe retry of reads. Do not automatically start a new paid run when transport fails. Do not disable cancellation just because polling failed; cancel action confirms, shows pending and eventual result. Use skeletons only before actual data, not fabricated metrics.

Evidence tab: discovered UI fields/types, experiment table with input fields, output, phase, status, duration, evidence ID; filters all/training/holdout/mismatch; paginated 20 rows, accessible captions, row detail drawer. Rules tab: actual model version and hash, candidate comparison table (training exact/denominator, residual, complexity), human-readable predicate/effect descriptions generated deterministically from DSL, evidence links, rejected hypotheses and counterexamples; JSON code panel with copy/export. Model revisions timeline. Counterexample callout uses actual/predicted difference, not an invented explanation. Mark candidate rules inferred, not observed facts.

Verification tab: score numerator/denominator, attempts and target errors, exact match rate, coverage by category, MAE/max error, mismatches table, uncertainty note, frozen hash. Chart (small bar or line only if data available) with accessible labels and tabular alternative. On insufficient evidence show partial banner rather than green check. Manual Compare tab: four validated controls, actual vs replica side by side, difference, exact match; quota visible, disabled until terminal model; note this test does not alter holdout score. Export CTA JSON evidence pack; if export fails show retry, not fake download. Behavioral diff (P1) on separate tab only when implemented; no dead controls.

Generated code tab (Phase 5B), between Verification and Compare: model status (frozen, or an explicitly chosen unverified candidate), verdict, model hash, accuracy and valid holdout count; then the source with a language choice (a radio group: C#, TypeScript, Python, Java), filename and required version, copy, download of one file, a contained scrolling viewer with line numbers and light highlighting drawn as text, and a ZIP of all four with a README; then what has and has not been checked, the run's limitations and the JSON evidence export. Switching language, copying and downloading source send no request. States: run not finished, reading models, models unreadable, no valid model, identity mismatch, untranslatable model, copy or download failed. It works for a retained run while live discovery is paused. The landing page names the workflow's last step, Generate.

## Screen C — Target editor and challenge
Target UI distinct light legacy style, functional standard labels and controls. Editor lets judge pick hidden config, generate immutable challenge URL, copy it, open challenge. Only authenticated encrypted opaque challenge token is in the URL; no plaintext config in page, responses or agent context. Friendly validation, no login. Challenge form amount, membership, region, weekend, quote action, pending/result/error. No side effects. Optional “Back to RuleZero” only in editor, not discovery target. Public target host and dashboard accessible independently.

## UX state matrix
- Idle: ready, target link, scope and budget.
- Invalid input: field error, focus, no request.
- Active: stage and real events; cancel; no artificial timers. If execution invocation interrupted, show reconnect until authoritative terminal/lease expiry; never fake progress.
- Busy/429: explain another run or quota, retry after server indication; no uncontrolled polling.
- Reconnecting: last data retained, non-blocking banner, retry.
- Complete high-match: measured result with caveat; never call 100% proof.
- Complete low-match / partial: explicit mismatch and limitation, preserve evidence/export.
- Failed / cancelled: clear stage and safe reason, available observations, start new run.
- Unsupported/blocked: permission/unsupported message, no bypass advice; owned fallback only.

## Visual QA
Check 1440×900, 1024×768, 390×844; keyboard-only start/cancel/export/compare, 200% zoom, reduced motion, no clipped metric text, long labels/IDs, empty/partial/busy/reconnect states. Use screenshot baselines for key states if time permits. Never sacrifice actual workflow for animations. Use loading/empty/error boundaries and test interaction rather than static screenshots alone.
