# Maintainer setup

The repository settings the repair loop needs, set up once. Regular development does not touch them.

- **Live-check GitHub App** with Issues, Pull requests and Contents (read and write) permissions and no Workflows permission, installed on this repository. Drills use it to push `drill/*` branches and merge repairs into them, so the ruleset must not cover `drill/*`. Variables `LIVE_CHECK_APP_ID` and `LIVE_CHECK_BOT_LOGIN` (its `<slug>[bot]` login); secret `LIVE_CHECK_APP_PRIVATE_KEY`.
- **Agent**: the Claude GitHub App installed, secret `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`, so runs draw on the maintainer's Claude subscription), variable `AGENT_BOT_LOGIN` (the login its pull requests are opened by), optional `AGENT_MAX_RUNS_PER_MONTH` (default 20).
- **Ruleset on `main`**: require a pull request, code-owner review, and the status checks `checks`, `fixtures (node)`, `fixtures (bun)`, `fixtures (deno)`, `fixtures (browser)`, `path-allowlist`, `live-check (node)` and `benchmark`, each pinned to GitHub Actions. The only bypass is repository admins in pull-request mode, so the maintainer can merge their own pull requests to code-owned paths but nobody can push to `main` directly. Allow auto-merge.
- **npm**: trusted publishing for `release.yml` and the GitHub environment `npm` (limited to `main`); the package refuses tokens. Setup and release procedures are in [release.md](release.md).
- **Labels**: `live-check`, `agent-repair`, `needs-maintainer`, `agent-queued`, `live-check-notice` and `drill`. [autorepair.md](autorepair.md) says how the loop uses them. `needs-maintainer` on an issue means the agent handed it over with a draft pull request, or the loop stopped trying; the queue skips such issues.
