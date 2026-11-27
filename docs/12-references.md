# 12 | References and assumptions (v2)
User-provided organizer Quickstart: Node LTS >=20, Next.js App Router, server-only OpenAI-compatible SDK, exact LITELLM_* env names, personal public GitHub, public production URL, no-login incognito check, summary <=600 characters, keep alive until winners, Accept Edits. User-provided personal gateway email: $25 nonrefilling total, 60 RPM, approximate expiry 29 December 2026, only Sonnet 5.5 and Haiku aliases, max_tokens, reserve judging; contact organizers if key fails. User additionally chose Vercel only and Claude Code throughout development. Do not reproduce personal key; it was masked and is not in pack.

Technical references checked for planning (not successful deployment):
- Vercel function limits https://vercel.com/docs/functions/limitations and duration https://vercel.com/docs/functions/configuring-functions/duration (Fluid Hobby up to 300s; verify current project).
- Vercel marketplace storage https://vercel.com/docs/marketplace-storage and Redis https://vercel.com/docs/redis (Upstash integration; verify access/limits).
- Serverless Chromium project https://github.com/Sparticuz/chromium (Playwright compatibility example; actual binary and bundling must be tested).
- Next.js App Router https://nextjs.org/docs/app and route handlers https://nextjs.org/docs/app/getting-started/route-handlers
- Playwright https://playwright.dev/docs/best-practices and network https://playwright.dev/docs/network
- LiteLLM https://docs.litellm.ai/docs/ and https://docs.litellm.ai/docs/supported_endpoints
- Claude Code settings https://code.claude.com/docs/en/settings and permissions https://code.claude.com/docs/en/permissions
- Prior art: BlackBoxToBlueprint https://arxiv.org/abs/2507.00180 and RESTler https://github.com/microsoft/restler-fuzzer. No exhaustive market audit or claim of unique invention.

Unverified: actual assigned alias capitalization and accepted options, gateway price/usage reporting and connectivity from Vercel, remaining balance, Marketplace Redis availability/free quota/organizer permission, Chromium bundle/runtime compatibility, actual deadline and judging dates. Vercel-only refers to app hosting; managed Marketplace storage is an explicit dependency assumption, not proven approved. If no durable storage, public paid execution is blocked. No application has been built or run; examples and thresholds are not actual measured performance. No plan guarantees bug-free code or a hackathon win.
