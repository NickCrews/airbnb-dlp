# Verification

How each promise in [contract.md](contract.md), and each limit on the repair agent, is checked. The commands are in [CONTRIBUTING.md](../CONTRIBUTING.md#commands).

## Tests

`pnpm test` runs three sets of tests:

- `src/test/`: verify that the implementation fulfils the public contract, so they check the repair agent's work: the agent can change the implementation but not these tests. They use the library only through its public entry point. `safety.test.ts` answers every request with the same response, so it needs no knowledge of Airbnb's requests, and checks what the library promises when Airbnb refuses it: a block, a challenge page or the safety net ends the call at its first request; a long Retry-After ends it and a short one is waited out; transient failures are retried a few times, backing off; `maxRequests`, `maxDurationMs` and an abort hold; and the trace reports every request. The fixture suite and the tests of public helpers such as `bookableStays` are here too.
- `src/implementation/test/`: tests of the implementation's parts, such as the parsers, the scheduler, search's map splitting and the client's handling of Airbnb's responses. The repair agent may edit them.
- `test/`: tests of the repository's own tooling (the live check, the path allowlist, the API check, the benchmark, drills and releases), maintainer-only.

Fixtures in `fixtures/<product>/<area>.json.gz` are complete exchanges recorded from airbnb.com by `pnpm record`, so the suite checks the parsers against real responses without sending requests. The fixture suite (`src/test/fixture-suite.ts`) also runs under Node, Bun, Deno and a browser (`fixtures (<runtime>)` in CI).

`pnpm api-check` fails unless the public modules alone declare the exported API: each public module's declarations must compile from its own source, with every export's type written out (TypeScript's isolated declarations), and must not refer to `src/implementation/`. So a change to `src/implementation/` can change how the API behaves but not its shape, and `pnpm typecheck` checks that the implementation fits the declared types.

## Live check

`pnpm live-check` runs the library against airbnb.com in the reference areas and checks the results against `THRESHOLDS` in `scripts/contract.ts`. It runs on a schedule every four hours and on every pull request (`live-check (node)` is a required check). A scheduled run that fails opens an issue for the repair agent; see [autorepair.md](autorepair.md).

`--small` is the short run, about 55 requests. A pull request that changes `src/` runs `--small --sustained` on Node, so a change's pace is measured against Airbnb before it merges. `--sustained` adds a default client's batch of 500 listings and 500 calendars, past the volume where Airbnb refuses an IP address that goes too fast.

### Notices

Some findings are notices rather than failures: the library still works, but something needs triage, and may need a decision only the maintainer can make. A notice does not fail the run. Each is filed as its own issue labelled `live-check-notice` and `agent-repair`, apart from the failure issue. The live check's log prints it as a `NOTICE` line; its values are in the notice's `detail` in `report.json`, in the run's `live-check-report-*` artifacts. [repair.md](repair.md#notices) says how to triage one.

## Benchmark

The benchmark runs the live check, so "works" means the same thing in both: an implementation completes when its live check passes. It adds what the client's trace shows: wall time, requests, refusals, retries, latency and bytes, in total and per product.

- Locally: `pnpm benchmark` measures this working tree, uncommitted changes included. `--base main` (or any git ref or directory) also measures the base on the same machine and reports a speed ratio: base time / candidate time, so above 1 is faster. Results go to `.benchmark/`: `benchmark.json`, `summary.md`, and each side's trace (`<side>.trace.ndjson`), log and report.
- On several IP addresses: push a branch, then `gh workflow run benchmark.yml --ref main -f candidate=<branch, SHA or PR number>`. Five runners each run `pnpm benchmark --base main` and a last job merges them and applies `BENCHMARK` from `scripts/contract.ts`. Read the result with `gh run download <run id> -n benchmark-merged`.
- Pacing: `--sustained` (on the runners, `-f sustained=true`) adds the live check's sustained-load stage to each side. A pull request that changes `src/implementation/scheduler.ts`, `src/implementation/call.ts`, `src/implementation/client.ts` or `src/implementation/transport/` gets it on the runners without asking.

Iterate locally; benchmark on the runners once a change looks right. One run on one machine shows whether something works, not whether it is stable. Every pull request into `main` runs the five-runner benchmark as the required `benchmark` check.

## Path allowlist

The required `path-allowlist` check fails a repair agent's pull request that touches any path `.github/CODEOWNERS` gives an owner. The paths it lists without an owner are the ones the agent may edit: `src/implementation/` (its own tests included), `fixtures/` and `research/`. The file starts with `* @NickCrews`, so a new file outside those paths is maintainer-only from the start, and changing it needs the maintainer's review. The check reads CODEOWNERS from the pull request's base, so a change cannot widen its own check, and it accepts only `*`, `/dir/` and `/file` patterns, refusing any it could read differently from GitHub.
