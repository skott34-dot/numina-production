# GitHub independence, no billing required, 2026-12-24

Owner: Samuel J. Kott, personal account skott34-dot, repo numina-production.
Goal: GitHub as archive and PR surface only. No paid dependency required to merge.

## Proven blockers
- Actions NUMINA and verify: jobs never start, account locked due billing issue. Code not exercised.
- Vercel: account blocked, no vercel.json in repo, verify rejects Vercel config. External GitHub App only. Active ruleset required_status_checks empty, Vercel not required there.
- Cloudflare Workers Builds failed on c73fbe02, dashboard integration, deploy path separate. No deploy in this plan.
- Cursor Bugbot neutral, CodeRabbit skipped on PR237. Advisory only, never required.
- Muse GitHub App lacks workflows permission, detailed logging patch cannot push workflow files yet.

## Independence design
1. Required gates run locally or self-hosted, receipts attached to PR: Node 26.13.0, npm ci ignore-scripts, build, tests, secret scan. GitHub checks advisory until billing lock cleared.
2. Remove external apps from repo: Vercel, Cursor, CodeRabbit, Cloudflare Workers Builds git integration if not used for deploy. Settings, Integrations, GitHub Apps, Configure, remove repository. Repo code cannot do this.
3. Ruleset: keep deletion, non-fast-forward, PR, signatures. Required status checks stay empty until a free, reliable check exists. Do not add Vercel, Cloudflare, Cursor, CodeRabbit as required.
4. Actions: either clear billing lock for free minutes, or disable Actions in repo Settings, Actions, General, Disable. Workflows remain in repo for later, detailed logging patch saved.
5. Self-hosted runner option: documented only. Conflict: repo AGENTS section 45 forbids self-hosted, Samuel previously allowed owner-authorized self-hosted. Decision needed before enabling. If enabled: dedicated machine, ephemeral, no secrets, fork PRs never run, labels numina-ci, Node 26 pinned.
6. Deploy stays manual Cloudflare staged path with Samuel exact approval, independent of GitHub checks.

## Samuel steps, no spend
- GitHub personal Settings, Billing: resolve locked banner or remove payment method and stay free. No purchase needed for public repo archive.
- Repo Settings, Integrations: remove Vercel, Cursor, CodeRabbit, Cloudflare Workers Builds from this repo if present.
- Grant Muse GitHub App workflows permission only if he wants workflow file edits pushed.

## Verification
PR237 merged c73fbe02, PR238 merged febfa26f. Checks red from billing and Vercel, not code. Local attache tests 18/18 Node 24, Node 26 rerun owed.
