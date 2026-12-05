## How to Repair a Failed Scheduled Check

Airbnb changes their site all the time. We test this frequently to catch breaking changes. This doc describes what to do when we detect that.

### 1. Triage

Reproduce before changing anything: run `pnpm live-check --small`, or replay the artifact's recordings. Then decide what actually broke:

- **Requests are refused** (a 4xx other than 403, 428 or 429). Usually a rotated persisted-query hash: `pnpm find-operation <Operation>` finds the current one in airbnb.com's JavaScript, including chunks a page loads only on demand, such as the reviews modal's, which a listing page's own `<script>` tags do not include. Update `OPERATIONS` in `src/airbnb.ts`. The JavaScript can carry a newer hash than one that still works, since Airbnb accepts several for a while; when the old one is rejected, the JavaScript's is the one to use. Airbnb sometimes changes an operation's variables at the same time, and the chunk that holds the hash also holds the code that builds them.
- **Responses changed**: a response parses wrongly, or a fill-rate or range check fails. Fix the parser in `src/products/`. Parsers find fields by key name and shape rather than fixed paths; keep them that way.
- **Refused by the rate limit** (a 401 with `x-airbnb-safety-net: True`, or a `sustained.*` failure). Airbnb refuses an IP address that sends too many requests in a window, for longer than 30 minutes. `runner.refused` means the IP address was refused at the run's first API request, before the library sent anything that could cause it: if your own run passes, close the issue as not reproduced. Otherwise `research/rate-limit/README.md` says what is known about the limit and how to measure it again; the pace is in `src/scheduler.ts`.
- **Blocked** (403, 428, 429 or Akamai's challenge page). Assume it is fixable: most blocks come from how fast or how bursty the requests are. Read the request timing in the log: which request was refused, what kind (an API call or an HTML page such as `/rooms/<id>`), and how many came just before it. Find out whether the requests or the volume caused it. Compare what the library sends with what a current browser sends to airbnb.com: headers in `src/identity.ts`, the TLS fingerprint profile in `src/transport/`. If they differ, make them match. If the run went faster than Airbnb allows, lower the defaults in `src/scheduler.ts`. If the requests already look like a current browser's and stay within Airbnb's limit, the block is Airbnb's decision about this client: hand the issue over (step 3).
- **Server or network errors** (5xx, timeouts). Check whether it persists. A 5xx on one operation while others succeed is often a malformed request, which is a repair. Failures across every operation that your own run does not reproduce are an outage: close the issue as not reproduced.

If your run passes and the recordings show nothing the code could fix, comment on the issue with what you checked and close it. A failure that comes back opens a new issue.

### 2. Repair

1. Fix the code.
2. If Airbnb changed what it sends or accepts for a product (a new response shape, request or operation), re-record that product's fixtures with `pnpm record <product>` in the same pull request. If the code misread responses that have not changed, leave the fixtures alone: the existing fixtures passing is the proof of the fix. Never re-record only to refresh the data.
3. Run `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm benchmark --base main`, which runs the live check on your tree and on main. A fix has to work and stay fast: one that passes by running much slower is not a repair.
4. Before opening the pull request, push your branch and benchmark it on the runners: `gh workflow run benchmark.yml --ref main -f candidate=<your branch>`, then `gh run watch` and `gh run download <run id> -n benchmark-merged`. If it fails the bar, find a faster fix.
5. Open one pull request whose description says: what broke, what changed upstream (or that nothing did), which fixtures were re-recorded and why, and the benchmark's result: speed ratio, refusals and a link to the run. Its body includes `Closes #<issue>`.

The pull request merges when the required checks pass. One of them, `benchmark`, runs the same five-runner benchmark of your pull request against its base: its live check passes on every runner, it is refused no more often than the base, and it runs at least 0.9 times as fast. When the base itself is broken, as in a drill, it is compared with the weekly benchmark of main instead.

### 3. Hand over

When you cannot fix it, comment on the issue with what you found, what you tried and what you think is needed, then add the `needs-maintainer` label. Hand over when:

- the fix needs a path in `contract/protected-paths.json`;
- the fix needs a new or upgraded dependency, such as a newer impit for a newer browser fingerprint;
- the block persists with a current browser's requests within Airbnb's limit;
- you tried and the live check still fails.