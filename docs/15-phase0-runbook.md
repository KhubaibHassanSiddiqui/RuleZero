# 15 | Phase 0 owner runbook

Steps only the owner may perform. Never paste a secret into Claude Code, a command line, chat, a screenshot or a log.

## Local commands

| Command | Purpose | Network / cost |
|---|---|---|
| `pnpm install --frozen-lockfile` | install; also sets `core.hooksPath=.githooks` | npm only |
| `pnpm dev` | web on 3000, target on 3001 | none until configured |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` / `pnpm build` | quality gates | none |
| `pnpm exec playwright install chromium` | local test browser (once per Playwright version) | Playwright CDN |
| `pnpm test:e2e` | browser and E2E tests; run `pnpm build` first; ports 3000/3001 must be free | localhost only |
| `pnpm secrets:test` / `secrets:tree` / `secrets:history` | secret protection | none |
| `pnpm test:redis:live` | admission probe on real Upstash, TTL keys under `rz:spike:` | your Redis quota |
| `pnpm smoke:models` | `GET /models` | gateway, no completion |
| `pnpm smoke:gateway haiku --confirm-paid` | one 16 output token completion | **paid** |

If Windows PowerShell reports that running scripts is disabled, use `pnpm.cmd` instead of `pnpm`. Do not change the execution policy for this.

Gitleaks is required: `winget install --id Gitleaks.Gitleaks --exact`. Hooks block if it is missing.

## 1. First push (foundation commit `c458298` exists locally)

Order: finish **GitHub settings** below, then run these checks, then approve the push.

```powershell
git remote get-url --push origin
```

It must print `https://github.com/KhubaibHassanSiddiqui/RuleZero.git`. Review the author identity that will become public:

```powershell
git log --format="%h %an <%ae> %s"
```

```powershell
git status --short
```

```powershell
pnpm secrets:history
```

Only after explicit approval (the pre-push hook checks the remote and scans again):

```powershell
git push -u origin main
```

Never use `--no-verify` or `git add -f`. If a scan fails, stop. If a real secret was exposed, rotate it and follow `docs/08-security.md`; deleting the file is not enough.

### GitHub settings (manual)
Repository **Settings** → sidebar section **Security and quality** → **Advanced Security**. Next to **Secret Protection** click **Enable**, then **Enable Secret Protection**. Inside that section, next to **Push protection**, click **Enable** (if a feature offers only **Disable**, it is already on). GitHub docs say account-level push protection is on by default (checked 2026-11-27; they do not say whether these can be enabled while the repository is empty). Confirm both Actions workflows (`ci`, `secret-scan`) pass after the first push.

## 2. Local environment

Copy `.env.web.example` to `apps/web/.env.local` and `.env.target.example` to `apps/target/.env.local`, then fill them in your editor. Confirm both are ignored:

```powershell
git check-ignore apps/web/.env.local apps/target/.env.local
```

Generate each secret separately in a private terminal that Claude Code cannot read (`SESSION_SIGNING_SECRET`, `TARGET_CHALLENGE_KEY`, `SPIKE_TOKEN`):

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

## 3. Vercel (two projects, personal account)

1. **Target**: import the repo, Root Directory `apps/target`, Next.js preset. Set `TARGET_CHALLENGE_KEY` and `TARGET_PUBLIC_ORIGIN` (stable production origin, no trailing slash; set after the first deploy, then redeploy). No gateway, Redis or session variables: health returns 503 if they are present.
2. **Web**: import again, Root Directory `apps/web`. Keep "include files outside the root directory" enabled.
3. Node 26.x comes from `engines`. Check the build log shows pnpm 12.23.0. If Vercel picks another pnpm, set `ENABLE_EXPERIMENTAL_COREPACK=1`. **Not yet verified on Vercel.**
4. Confirm Fluid Compute is on. Hobby maximum duration is 300 s (docs checked 2026-11-27); confirm in your dashboard.
5. Marketplace → Upstash Redis, connect to **web only**, if organizers permit it. Record the free quota. `KV_REST_API_URL` / `KV_REST_API_TOKEN` names are also accepted.
6. Set the `.env.web.example` variables for Production with `RUNS_PAUSED=true` and `BUDGET_PHASE=development`. Do not set the gateway key on Preview.

## 4. Deployed spike (zero model calls)

Set `SPIKE_TOKEN` (32+ characters) on the web project and redeploy. Replace the host, then run in your own PowerShell. The token is typed at a masked prompt.

```powershell
$web = 'https://YOUR-WEB-PROJECT.vercel.app'
```

These commands work in Windows PowerShell 5.1 and PowerShell 7.

```powershell
$secure = Read-Host 'SPIKE_TOKEN' -AsSecureString
$auth = @{ authorization = "Bearer " + [System.Net.NetworkCredential]::new('', $secure).Password }
Remove-Variable secure
```

Browser: expect `ok: true`, `serverless: true`, five submissions (including the repeated 25), `editorBlocked`, `freshContextClean` and a numeric `relaunchMs` (second browser for the fresh session). Run it once cold and again warm; record version and latencies.

```powershell
try {
  Invoke-RestMethod -Method Post -Uri "$web/api/spike/browser" -Headers $auth -TimeoutSec 120 | ConvertTo-Json -Depth 5
} catch {
  "HTTP status: $([int]$_.Exception.Response.StatusCode)"
  $_.ErrorDetails.Message
}
```

Redis atomicity (expect `passed: true`):

```powershell
$probe = Invoke-RestMethod -Method Post -Uri "$web/api/spike/redis" -Headers $auth -ContentType 'application/json' -Body '{"action":"probe"}'
```

```powershell
$probe | ConvertTo-Json -Depth 5
```

Persistence from a separate invocation (expect `persistedCalls` 12; repeat after a redeploy within 10 minutes):

```powershell
Invoke-RestMethod -Method Post -Uri "$web/api/spike/redis" -Headers $auth -ContentType 'application/json' -Body (@{ action = 'read'; probeId = $probe.probeId } | ConvertTo-Json)
```

Also check: `/api/health` on both projects, and the function size in the build output. Then delete `SPIKE_TOKEN` and redeploy. Delete `apps/web/app/api/spike/` before public release.

If Chromium fails, make one bounded fix attempt (`docs/14`), then decide on the labelled API-only fallback.

## 5. Gateway smoke (approval required, in this order)

```powershell
pnpm smoke:models
```

If an alias is `MISSING`, stop and report the exact spelling shown. Do not substitute another model. If both are present, one paid Haiku call:

```powershell
pnpm smoke:gateway haiku --confirm-paid
```

Only if needed, one Sonnet call:

```powershell
pnpm smoke:gateway sonnet --confirm-paid
```

Record privately (not in Git): usage, any cost header, whether `max_tokens` was respected, remaining balance. Count these as imported development spend. Then choose:

- **verified-price**: fill the four per-million rates and the three call caps.
- **conservative-call-cap**: approve caps explicitly and set `BUDGET_ENFORCEMENT_MODE`.

Note: the Phase 0 ledger reserves whatever cost it is given. The rate-based cost estimator is Phase 3 work, so no paid application run is possible or permitted yet.

## 6. Complete G0 (one hosted pass, no model calls)

1. After the probe code is pushed and both deployments are Ready, add `SPIKE_TOKEN` (new random value, Sensitive, Production only) to the web project, keep `RUNS_PAUSED=true`, apply the owner's budget settings, confirm Fluid Compute is on, and redeploy once.
2. In your own PowerShell, at the repository root:

```powershell
$secure = Read-Host 'SPIKE_TOKEN' -AsSecureString
$env:SPIKE_TOKEN = [System.Net.NetworkCredential]::new('', $secure).Password
Remove-Variable secure
```

```powershell
pnpm.cmd verify:g0
```

3. Delete `SPIKE_TOKEN` in Vercel, redeploy, then prove the old token no longer works and clear it:

```powershell
pnpm.cmd verify:g0 --removed
```

```powershell
Remove-Item Env:SPIKE_TOKEN
```

`verify:g0` sends the token only to the fixed web origin and never prints it. It checks both health endpoints, two hosted browser runs, admission and persistence, every ledger refusal path with lease expiry, and eight simultaneous lease requests.

## 7. Read-only gateway key and pricing query (no inference)

```powershell
pnpm.cmd smoke:gateway-info
```

GET requests only, with your local key. Lines marked `PRIVATE` (spend, budget, remaining) stay with you; commit none of the output. A 401, 403 or 404 means that route is not available to this key: ask the organizers instead. Reported rates are the gateway's LiteLLM settings, not confirmed billing. Before using them, check that the predicted 25 + 16 token cost matches each smoke call's `x-litellm-response-cost` header.
