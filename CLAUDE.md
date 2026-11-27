# Claude Code project instructions (read automatically)
Read AGENTS.md and obey it. README.md is the entry point; TASKS.md is the implementation order. Before work read docs/13-litellm.md, docs/14-vercel.md and phase-specific specs/contracts. This is a two-day hackathon, Vercel-only hosting, one personal public repo. Work in Accept Edits (`claude --permission-mode acceptEdits` if supported by installed CLI); never use bypass permissions, full auto, or unattended shell. Review commands with the human. Do not read or print `.env.local`, shell credentials, company folders or browser profiles. The human enters the LiteLLM key only into ignored local env and Vercel production env; coding assistant's own license is separate from runtime LiteLLM. No paid calls without explicit approval, no key in prompts. Implement one phase at a time, run actual checks, update TASKS/IMPLEMENTATION_STATUS only for evidence. Do not change supported scope, fake output, silently bypass UI, or claim all tests passed without running them. If browser fails, follow explicit fallback gate. Before deployment/push stop for approval. See PROMPT.md for copy-ready prompts.

## Mandatory Git and Secret Protection Policy

- Install and configure Gitleaks for automated
  secret scanning.

- Install pre-commit and pre-push hooks that block
  operations when secret scanning fails.

- Scan staged changes, outgoing commits and Git
  history before the initial public push.

- Configure GitHub Actions secret scanning.

- Enable GitHub push protection where available.

- Add custom detection rules for LiteLLM keys,
  Redis credentials and Vercel tokens.

- Never force-add ignored files or bypass hooks
  using --no-verify.

- Review untracked files before using git add.

- Verify that environment example files contain
  placeholders only.

- Never expose secrets through Claude Code,
  MCP tools, logs, screenshots or browser traces.

- Configure Claude Code permission restrictions
  for sensitive files wherever supported.

- Verify the personal repository remote before
  every push.

- Obtain explicit human approval before pushing.

- If secret scanning fails, stop immediately.

- Test the protection mechanism using harmless
  synthetic credentials.

- Security failures are blocking acceptance
  criteria, not optional recommendations.