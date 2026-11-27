# Changes from v1 to v2

- Vercel-only app hosting: two projects in one public repo, Node Functions with Fluid Compute; no long-lived container, SQLite, or after-response worker. Added durable Vercel Marketplace Redis dependency (permission/quota to confirm), bounded execute invocation, fencing and interruption behavior.
- Production Chromium candidate is playwright-core + compatible pinned @sparticuz/chromium; local Playwright retained. Mandatory Phase 0 hosted browser proof, no external browser service. Explicit API fallback if blocked; loses UI-only claim.
- Target immutable challenge uses authenticated encrypted server-side token, separate target key; no persistent target DB or shared oracle. Token expires in 24h; create fresh challenges during judging.
- Organizer email: exact base URL, two allowed aliases verified via /models, role routing, max_tokens, $25 nonrefilling cap, 60 RPM, approx 29 Dec expiry. Proposed $8/$15/$2 allocation, shared durable phase/global accounting, 45 RPM local ceiling, lower runtime call/token defaults. Prices unknown; validate before public paid use.
- Claude Code only: automatic CLAUDE.md, sequential phase prompts, Accept Edits, owner approvals, no key pasted into coding assistant, progress evidence tracker. Removed Cursor-specific rules.
- Public GitHub/production URLs, <=600-character summary, incognito access, keep alive until winners, key leak response and monitoring explicitly included.
- Added actual model alias to agent event schema. Existing UI, rule semantics, machine contracts, commercial roadmap and fixtures retained and updated for serverless design.

Validation of documents: 10 JSON Schemas valid; example model and all 8 arithmetic input fixtures validate; expected cents independently recomputed; no literal sk- style secret detected. These checks do not validate future application code, gateway calls, Vercel deployment, Redis scripts, browser runtime or customer demand.
