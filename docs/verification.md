# Verification

How each promise in [contract.md](contract.md), and each limit on the repair agent, is checked. The commands are in [CONTRIBUTING.md](../CONTRIBUTING.md#commands).

## Tests

`pnpm test` runs the unit tests and the fixture suite. Fixtures in `fixtures/<product>/<area>.json.gz` are complete exchanges recorded from airbnb.com by `pnpm record`, so the suite checks the parsers against real responses without sending requests. The same suite runs under Node, Bun, Deno and a browser (`fixtures (<runtime>)` in CI).

`pnpm api-snapshot` fails if the exported API differs from `contract/api-snapshot.d.ts.txt`.

## Live check

`pnpm live-check` runs the library against airbnb.com in the reference areas and checks the results against `contract/thresholds.json`. It runs on a schedule every four hours and on every pull request (`live-check (node)` is a required check). A scheduled run that fails opens an issue for the repair agent; see [autorepair.md](autorepair.md).

`--small` is the short run, about 55 requests. `--sustained` adds a default client's batch of 500 listings and 500 calendars, past the volume where Airbnb refuses an IP address that goes too fast.

### Notices

Some findings are notices rather than failures: the library still works, but something needs triage, and may need a decision only the maintainer can make. A notice does not fail the run. Each is filed as its own issue labelled `live-check-notice` and `agent-repair`, apart from the failure issue. The live check's log prints it as a `NOTICE` line; its values are in the notice's `detail` in `report.json`, in the run's `live-check-report-*` artifacts. [repair.md](repair.md#notices) says how to triage one.

## Benchmark

The benchmark runs the live check, so "works" means the same thing in both: an implementation completes when its live check passes. It adds what the client's trace shows: wall time, requests, refusals, retries, latency and bytes, in total and per product.

- Locally: `pnpm benchmark` measures this working tree, uncommitted changes included. `--base main` (or any git ref or directory) also measures the base on the same machine and reports a speed ratio: base time / candidate time, so above 1 is faster. Results go to `.benchmark/`: `benchmark.json`, `summary.md`, and each side's trace (`<side>.trace.ndjson`), log and report.
- On several IP addresses: push a branch, then `gh workflow run benchmark.yml --ref main -f candidate=<branch, SHA or PR number>`. Five runners each run `pnpm benchmark --base main` and a last job merges them and applies `contract/benchmark.json`. Read the result with `gh run download <run id> -n benchmark-merged`.
- Pacing: `--sustained` (on the runners, `-f sustained=true`) adds the live check's sustained-load stage to each side. A pull request that changes `src/scheduler.ts`, `src/call.ts`, `src/client.ts` or `src/transport/` gets it on the runners without asking.

Iterate locally; benchmark on the runners once a change looks right. One run on one machine shows whether something works, not whether it is stable. Every pull request into `main` runs the five-runner benchmark as the required `benchmark` check.

## Path allowlist

The required `path-allowlist` check fails a repair agent's pull request that touches a path in `contract/protected-paths.json`. CODEOWNERS lists the same paths, so changing them needs the maintainer's review.
