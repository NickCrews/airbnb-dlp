# Autorepair

Airbnb changes its site often, and each change can break the library. A loop of scheduled checks and a coding agent finds and repairs those breaks.

## The loop

1. Every test, the live check against airbnb.com among them, runs every four hours ([verification.md](verification.md#tests)).
2. A failing run opens one issue labelled `live-check` and `agent-repair`; later failing runs comment on it only when the failing tests change. Each notice opens its own issue labelled `live-check-notice` and `agent-repair`.
3. The `agent-repair` label starts a repair session (`agent-repair.yml`), which follows [repair.md](repair.md). It either closes the issue as not reproduced or opens a pull request.
4. A ready pull request auto-merges once the required checks pass (`auto-merge.yml`), and the merge releases a patch version ([release.md](release.md)). A draft pull request, with `needs-maintainer` on the issue, waits for the maintainer.

The agent may update how requests are built, how responses are parsed, request headers, the TLS fingerprint profile and the default request rate, but never uses proxies, rotates IP addresses or solves challenges. Its full limits are in [repair.md](repair.md#limits).

`agent-queue.yml` runs hourly and starts a session for every open issue still waiting for one, such as one whose session stopped on the Claude subscription's usage limit. A session that ends with no pull request and no closed issue labels the issue `needs-maintainer`. After two repair pull requests are closed unmerged, the issue goes to the maintainer.

## Drills

The **Drill** workflow (Actions, Run workflow) tests the loop without waiting for Airbnb to change. Its `scenario` input chooses what to break:

| Scenario | Breaks | Expected path |
|---|---|---|
| `none` | nothing: a plain full live-check run | none |
| `stale-hash` | the reviews query's persisted-query hash | RequestRejected, repaired by the agent |
| `parser-break` | the calendar parser's date field | ResponseChanged, repaired by the agent |

A drill commits the breakage to a new `drill/<run id>` branch, runs the live check there, and files the issue through the real path with a `drill` label. The agent repairs against the drill branch. The drill then waits for the required checks on the agent's pull request, merges it into the drill branch, and runs the live check again. A hand-over (a draft pull request) fails the drill. The run summary has a pass or fail for each step. Afterwards the drill closes its issue and deletes its branch, unless `keep_branch` is set. Nothing touches `main` and nothing is released. Drill runs count toward the agent's monthly run limit.

The agent can see the drill branch's history, so a drill tests the loop's plumbing and the agent's diagnosis under easy conditions, not under a real upstream change.
