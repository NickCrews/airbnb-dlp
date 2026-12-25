# Verification

How each promise in [contract.md](contract.md), and each limit on the repair agent, is checked. The commands are in [CONTRIBUTING.md](../CONTRIBUTING.md#commands).

## Tests

Every test is a vitest test. Tags in `vitest.config.ts` say what a test does: `network` sends requests to airbnb.com, and `heavy` sends enough of them to risk Airbnb refusing the IP address. Projects say where it runs: `node` runs every test file, and `browser` runs the fixture suite again in headless Chromium.

- `pnpm test` (the same as `pnpm test:offline`) runs the `node` project without `network`: nothing is sent to airbnb.com, so it is safe to run as often as you like.
- `pnpm test:run` runs everything, both projects and every tag. Narrow it with vitest's own options, which it passes on: `pnpm test:run --tags-filter="network and !heavy"` runs the live check without the sustained load, about 150 requests, and `pnpm test:run --project browser` runs the fixture suite in Chromium.

CI runs every test on every pull request and every four hours on `main` (`.github/workflows/test.yml`, the required checks `test (<runtime>)`): Node runs everything; Bun and Deno run everything but the heavy tests, since the sustained load measures the pace, which does not depend on the runtime; and `test (browser)` runs the `browser` project. Each runner is used once, so a runner Airbnb refuses costs only that run.

The test files are in three sets:

- `src/test/`: verify that the implementation fulfils the public contract, so they check the repair agent's work: the agent can change the implementation but not these tests. They use the library only through its public entry point. `safety.test.ts` answers every request with the same response, so it needs no knowledge of Airbnb's requests, and checks what the library promises when Airbnb refuses it: a block, a challenge page or the safety net ends the call at its first request; a long Retry-After ends it and a short one is waited out; transient failures are retried a few times, backing off; `maxRequests`, `maxDurationMs` and an abort hold; and the trace reports every request. The fixture suite and the tests of public helpers such as `bookableStays` are here too, and so is the live check (`src/test/live/`, below), the tests tagged `network`.
- `src/implementation/test/`: tests of the implementation's parts, such as the parsers, the scheduler, search's map splitting and the client's handling of Airbnb's responses. The repair agent may edit them.
- `test/`: tests of the repository's own tooling (the live check, the path allowlist, the API check, the benchmark, drills and releases), maintainer-only.

Fixtures in `fixtures/<product>/<area>.json.gz` are complete exchanges recorded from airbnb.com by `pnpm record`, so the suite checks the parsers against real responses without sending requests. `<area>` is a reference area, `missing` for a listing that does not exist, or `monthly` for stays Airbnb prices by the month. The fixture suite (`src/test/fixtures.test.ts`) runs under Node, Bun, Deno and in Chromium: vitest itself runs on Bun and Deno, and the `browser` project runs it in vitest's browser mode.

`pnpm api-check` fails unless the public modules alone declare the exported API: each public module's declarations must compile from its own source, with every export's type written out (TypeScript's isolated declarations), and must not refer to `src/implementation/`. So a change to `src/implementation/` can change how the API behaves but not its shape, and `pnpm typecheck` checks that the implementation fits the declared types.

## Live check

The live check runs the library against airbnb.com in the reference areas (`contract/reference-areas.ts`). It is one vitest file, `src/test/live/live-check.test.ts`, whose tests run in order through one client at the library's defaults; each test holds its own threshold, and each call caps its requests with `maxRequests`. Once Airbnb blocks the run, nothing more is sent and every later test is skipped, so the block is the one failure reported. Without its heavy tests it sends about 150 requests. A scheduled run that fails opens an issue for the repair agent; see [autorepair.md](autorepair.md).

The one heavy set is the sustained load: a default client's batch of 500 listings and 500 calendars, about 1,100 requests, past the volume where Airbnb refuses an IP address that goes too fast. It runs on Node in every CI run, so a change's pace is measured against Airbnb before it merges.

The live check uses the library through its public entry point, with two exceptions: it sends requests through the implementation's own transport (`src/implementation/transport/impit.ts`), so it checks the TLS fingerprint users get, and it checks the amenity table's search ids (`src/amenities.ts`) against the filter panel in Airbnb's search responses. `LIVE_LIB=<dir>` points it at another build: a package directory with `dist/`, or a checkout with `src/`.

A run writes to `.live-check/out/`: `results.json` (vitest's JSON report), `log.txt`, `recordings.json.gz`, `fill-rates.json`, which the next runs' fill-rate baselines read, and `notices/`.

### Notices

Some findings are notices rather than failures: the library still works, but something needs triage, and may need a decision only the maintainer can make. A notice does not fail the run. Each is filed as its own issue labelled `live-check-notice` and `agent-repair`, apart from the failure issue. The live check's log prints it as a `NOTICE` line; its values are in `notices/<check>.json`, in the run's `live-check-report-*` artifacts. [repair.md](repair.md#notices) says how to triage one.

## Benchmark

The benchmark runs the live check, so "works" means the same thing in both: an implementation completes when its live check passes. It adds what the client's trace shows: wall time, requests, refusals, retries, latency and bytes, in total and per product.

- Locally: `pnpm benchmark` measures this working tree, uncommitted changes included. `--base main` (or any git ref or directory) also measures the base on the same machine and reports a speed ratio: base time / candidate time, so above 1 is faster. Results go to `.benchmark/`: `benchmark.json`, `summary.md`, and for each side a `<side>/` directory with its live check's output and its trace (`trace.ndjson`).
- On several IP addresses: push a branch, then `gh workflow run benchmark.yml --ref main -f candidate=<branch, SHA or PR number>`. Five runners each run `pnpm benchmark --base main` and a last job merges them and applies `contract/benchmark.ts`. Read the result with `gh run download <run id> -n benchmark-merged`.
- Pacing: `--sustained` (on the runners, `-f sustained=true`) adds the live check's heavy tests, the sustained load, to each side. A pull request that changes `src/implementation/scheduler.ts`, `src/implementation/call.ts`, `src/implementation/client.ts` or `src/implementation/transport/` gets it on the runners without asking.

Iterate locally; benchmark on the runners once a change looks right. One run on one machine shows whether something works, not whether it is stable. Every pull request into `main` runs the five-runner benchmark as the required `benchmark` check.

## Path allowlist

The required `path-allowlist` check fails a repair agent's pull request that touches any path `.github/CODEOWNERS` gives an owner. The paths it lists without an owner are the ones the agent may edit: `src/implementation/` (its own tests included), `fixtures/` and `research/`. The file starts with `* @NickCrews`, so a new file outside those paths is maintainer-only from the start, and changing it needs the maintainer's review. The check reads CODEOWNERS from the pull request's base, so a change cannot widen its own check, and it accepts only `*`, `/dir/` and `/file` patterns, refusing any it could read differently from GitHub.
