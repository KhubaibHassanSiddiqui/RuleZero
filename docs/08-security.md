# 08 | Security, privacy, abuse and safe agent operation

## Threat model and controls
| Threat | Required mitigation / test |
|---|---|
| SSRF, open proxy, redirect, subresource access | exact server-owned origin/path/method allowlist; HTTPS prod; reject userinfo/query/fragment; no arbitrary DNS host; block all other browser requests and redirects; owned target only; service workers blocked; negative tests for internal addresses and redirects |
| Prompt injection in UI or responses | only visible compact typed data; role prompts treat data as untrusted; validate every decision; no privileged tool; sanitize displayed text; refuse unsupported actions |
| Arbitrary code execution | DSL schema, typed interpreter, no eval/shell/agent script; browser locators registry server-side; only approved read-only sandbox actions |
| Public key/credit abuse | server-only gateway, gateway spend cap, persistent global admission/call/cost limits, per-owner + trusted-proxy rate limits, single concurrency, bounded time/retries; 429 before model call |
| Cross-run access / IDOR | signed HttpOnly owner cookie, owner-scoped lookup, unguessable IDs, 404 foreign runs; no query secrets or sharing by default |
| CSRF | SameSite Strict, verify exact Origin on POST, JSON only, no wildcard CORS; test cross-origin rejection |
| XSS | React escaping, no dangerouslySetInnerHTML, no raw model markup or SVG, CSP compatible with Next, frame-ancestors none, no open redirects |
| Hidden configuration leakage | separate Vercel target project and encryption key, no config in HTML/JS, no editor access by worker, no direct API bodies in UI mode, no prompts with oracle; verify network and logs |
| Secrets in environment / logs | `.env*` ignored except example, secret manager, browser subprocess env scrubbed, no `NEXT_PUBLIC_` secrets, error redaction, no raw headers/prompts, CI secret scan; rotate if exposed |
| Resource exhaustion | max 16 KiB requests, bounded output/evidence, deadlines, cleanup, cap sessions/challenges, Redis TTL/limits, single lease, no uploads |
| Non-deterministic or side-effectful actions | approved stateless quote only, detect inconsistent observations, never submit actual orders, no payments or production accounts |
| Supply chain | lockfile, review dependencies/scripts, pinned dependencies and compatible Chromium version, dependency audit, no unrestricted browser |

## Abuse budget policy
See docs/13-litellm.md for exact organizer limits and financial policy. Shared Redis atomic reservation, global and phase call/cost counters, single active lease and global <=45 dispatches/minute (gateway limit 60 RPM). Default 12 calls/40k reported tokens/100 target attempts/180s per run; never trust client limits. Cost upper bounds depend on verified rates and token estimates; gateway's $25 cap is the final hard external cap, not a substitute for judging reserve. Unknown price -> explicit conservative call ceiling approved by owner/organizer or pause paid public flow; do not claim dollar guarantee. Rate limit new runs (default 2 per anonymous owner per hour, adjust only after measuring), poll separately; global scope covers cookie resets. Derive IP only from platform-trusted metadata if used; hash and expire. No public admin endpoint. Pause via Vercel env and shared Redis flag (owner-only operational setting), never via unauthenticated route. Fail closed if Redis cannot reserve. Manual compare max 5/run, separate target limit. Keep evaluation budget across redeploys; no reset on release.

**Phase 6.** Per-address limits (docs/17) use only the address headers Vercel sets, store a keyed hash that expires, and apply only on a hosted deployment. They slow one network down; a caller with several addresses can still use up the run allowance, which the ledger's caps bound. The shared pause flag is now reported by health. Browser close is waited for at most 5 s. Playwright gives no process handle for a launched browser, so one that does not close is left behind, not killed.

## Browser isolation
Fresh browser contexts for training, holdout and manual compare; no persistent login, credentials, downloads, local files, extensions or arbitrary sites. Browser child env explicitly excludes LiteLLM, Redis and target/session secrets. Serverless Chromium runs only against the exact owned synthetic target. Block unapproved paths, subresources, redirects, popups, websockets/service workers; no editor access. If sandbox flags are unavailable in the runtime, do not broaden targets; document limitation. A production enterprise worker would require stronger isolation. CAPTCHA/login/bot challenge means stop, not bypass; no private API probing.

## Data policy
Only made-up data. Anonymous owner capability expires after 24h; target encrypted tokens expire and Redis run evidence expires. Export initiated by owner; no public run listings. Do not send real client/company/customer data or credentials to model. Store sanitized observations, counts, model JSON and timestamps only. No analytics tracking by default. Use TLS, security headers, no-store API responses. Do not persist raw screenshots or prompts. Use safe logs with IDs, stage, duration, token counts, error code; avoid printing target response bodies. Document limitations and acceptable use on landing.

## Generated source (Phase 5B)
Source is generated in the browser from an already validated model. The model is validated again and its hash confirmed; emitters copy only numbers in range and values from fixed lists, and write no rule ID, agent text, limitation, link, token, run ID or cost. Filenames and ZIP entry names are fixed (the archive name adds 12 characters of the checked hash). The viewer renders text, never HTML. The application never evaluates, compiles or runs generated code, and has no endpoint that could. Compilers and interpreters are used only by the parity tests, in a temporary folder, on files made from synthetic test models; they are not application dependencies and are not deployed. `verify:client` and `verify:trace` are unchanged by this feature.

## Developer guardrails
Individual repo and own deployment; Accept Edits, no full auto, no unrelated filesystem access, no company credentials. Review every AI-assisted command. Do not commit `.env`, auth state, local storage dumps, browser traces, screenshots with secrets or host credentials. Run `git diff --check`, inspect staged diff and run a secret scanner before push. Never expose LiteLLM key in browser network. If leaked: immediately contact the organizer contacts from the event email so organizers can disable and reissue; pause deployment, remove/rotate secret and inspect history/logs. Deleting a file is insufficient. No real deployment actions without owner approval.
