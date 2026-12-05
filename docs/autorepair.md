## How the library stays working

Airbnb changes their site all the time. We test this frequently to catch breaking changes.

A scheduled live check runs the library against airbnb.com. When it fails, it opens an issue. A coding agent repairs it automatically. The agent may update how requests are built, how responses are parsed, request headers, the TLS fingerprint profile and the default request rate, but never uses proxies, rotates IP addresses or solves challenges.

## Drills

The **Drill** workflow (Actions, Run workflow) tests the self-healing loop without waiting for Airbnb to change. Its `scenario` input chooses what to break:

| Scenario | Breaks | Expected path |
|---|---|---|
| `none` | nothing: a plain full live-check run | none |
| `stale-hash` | the reviews query's persisted-query hash | RequestRejected, repaired by the agent |
| `parser-break` | the calendar parser's date field | ResponseChanged, repaired by the agent |

A drill commits the breakage to a new `drill/<run id>` branch, runs the live check there, and files the issue through the real path with a `drill` label. The agent repairs against the drill branch. The drill then waits for the required checks on the agent's pull request, merges it into the drill branch, and runs the live check again. The run summary has a pass or fail for each step. Afterwards the drill closes its issue and deletes its branch, unless `keep_branch` is set. Nothing touches `main` and nothing is released. Drill runs count toward the agent's monthly run limit.

The agent can see the drill branch's history, so a drill tests the loop's plumbing and the agent's diagnosis under easy conditions, not under a real upstream change.

## Notices

Some live-check findings are notices rather than failures: the library still works, but something needs triage, and may need a decision only the maintainer can make. A notice does not fail the run. Each is filed as its own issue labelled `live-check-notice` and `agent-repair`, apart from the failure issue, and starts a repair session like a failure does. The live check's log prints it as a `NOTICE` line; its values are in the notice's `detail` in `report.json`, in the run's `live-check-report-*` artifacts.

- **A value outside a closed set** (a `values.<field>` notice): Airbnb sent a room type, bedroom line or bathroom line the library maps to null. Look at the values. If one is a new wording of a value the library already has, such as another way of writing a shared bath, fix the parser in `src/products/` and open a pull request as for a failure. If one is a value not yet in the set, such as a fifth room type or a new bathroom access, adding it changes the public contract: hand the issue over (step 3) with the value and how many listings had it. If the issue has both, fix the wordings: once the fix merges, the next run files the remaining values as a new notice.