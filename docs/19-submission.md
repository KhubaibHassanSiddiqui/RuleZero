# 19 | Submission pack
The judge walkthrough, results and limitations are in [README.md](../README.md).

## Links
- Repository: https://github.com/KhubaibHassanSiddiqui/RuleZero
- Production: https://rulezero-web.vercel.app
- LegacyMart: https://rulezero-target.vercel.app

## Project summary (limit 600 characters; this is 525, or 529 if line breaks count twice)
```text
RuleZero helps teams modernizing legacy software recover undocumented pricing logic from a running web form, without its source code (prototype: two forms).
• AI agents pick real browser experiments, propose rules, then hunt for counterexamples.
• Code, not AI, scores rules and tests the final one on unseen inputs. It can fix price thresholds, and labels its fixes.
• Outputs C#, TypeScript, Python and Java.
Hosted scored runs, earlier builds: demo 23–30 of 30 (5 runs), independent app 30/30 (1 run). Evidence, not proof.
```
The demo range covers runs that got a score. Two early runs ended without one and one was cancelled (README, "Recorded results").

## 30-second pitch
> Replacing old software is risky when nobody knows its pricing rules. RuleZero works them out from a running web form, without the source code. AI agents run experiments in a real browser, propose rules, then try to break them. Plain code scores the rules and tests the final ones on inputs the agents never saw, so you see every miss. Then you can download them in C#, TypeScript, Python or Java. It's a prototype on two forms, and its score is evidence, not proof.

## Backup recording script (about 2 minutes; the owner records it)
**Label it:** keep the caption **"PRERECORDED: not a live run"** on screen throughout, and put the same words in the file name and wherever it is linked.

**Use Package Calculator only.** It needs no challenge link. Do not open LegacyMart, its editor, Instant Discovery, Custom Blind Challenge or the paste box: **no LegacyMart challenge link may appear.**

**Before recording:** use a clean private window with only RuleZero open. Hide bookmarks, other tabs and notifications. Do not show Vercel, Redis, the gateway, developer tools, a terminal or any settings. This is a real paid run, so record it only when you choose to spend it.

| Show | Say |
|---|---|
| Home page headline | "This is a prerecorded run. RuleZero works out undocumented pricing rules from a running web form." |
| Package Calculator card and its caution | "Someone else built this calculator. RuleZero is told how to use the form, not how it prices. It reloads before every submission, because repeating without a reload looks like a bug." |
| Click **Start Discovery on Package Calculator**; agent activity | "Agents choose experiments and propose and challenge rules. Code runs the browser and keeps score." (Waiting time may be cut or sped up; label the cut.) |
| **Your result** | Read the score and status exactly as shown. |
| Rules and test results | "These inputs were never shown to the agents. Every miss is listed." |
| Generated code tab | "Plain code translates the rules into four languages. This is not the original source." |
| End on the result | "Evidence on sampled inputs, not proof. It works with two forms today." |

Keep whatever result the run gives. If you re-record, do not present the new take as the only attempt.

Before sharing, watch it once for links, tokens, account names and notifications. Do not commit the video.

## Final submission checklist
- [ ] Open the repository, production and LegacyMart links in a private window, signed out.
- [ ] `https://rulezero-web.vercel.app/api/health` reports ready and not paused.
- [ ] Privately check the gateway key's remaining balance and expiry. Do not copy figures anywhere shared.
- [ ] Confirm both Vercel projects show a ready production deployment.
- [ ] Paste the summary into the form and check the form's own character count.
- [ ] Enter the repository URL and the production URL `https://rulezero-web.vercel.app` (not a preview or per-deployment URL).
- [ ] Add the recording only if the form asks or allows, labelled as prerecorded.
- [ ] Submit it yourself, before the deadline, and keep the confirmation.

## Until winners are announced (owner only)
- Keep **both** Vercel projects and the Redis store running. Do not delete, rename or reset them, rotate keys without need, or push to `main` without need (every push redeploys both apps).
- If judging runs past about **29 December 2026**, ask the organizer about the key. Do not substitute a personal key.
- **Watch, at least daily and more often during judging:**
  - the key's remaining balance (private). Anyone with the link can spend it, it cannot be refilled, and the app counts calls rather than money;
  - the call and target-attempt caps: when one is reached, new runs are refused;
  - web health, and Vercel usage, errors and firewall activity;
  - Redis quota and availability.
- **If you see unexpected spending or abuse:** pause runs (set `RUNS_PAUSED=true` in the web project and redeploy), check health says paused, then contact the organizer. Never reset the ledger. If a secret may have leaked, ask the organizer to disable and reissue the key.
- Do not unpause or change caps without deciding what remains to spend.

## Roadmap only (not built)
Behavioral diff between two inferred models (P7.3, not pursued for this submission).
