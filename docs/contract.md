# Contract

## What the library promises

The public contract is in `contract/` and in the design doc's "Public contract" section: the exported API (`contract/api-snapshot.d.ts.txt`), the live-check thresholds (`contract/thresholds.json`) and the reference areas (`contract/reference-areas.json`). A change that keeps the contract is a patch. Only the maintainer changes the contract.

## Releases and Versioning

See `./release.md`.

## Tests

## Performance

The benchmark runs the live check, so "works" means the same thing in both: an implementation completes when its live check passes. It adds what the client's trace shows: wall time, requests, refusals, retries, latency and bytes, in total and per product.

- Locally: `pnpm benchmark` measures this working tree, uncommitted changes included. `--base main` (or any git ref or directory) also measures the base on the same machine and reports a speed ratio: base time / candidate time, so above 1 is faster. Results go to `.benchmark/`: `benchmark.json`, `summary.md`, and each side's trace (`<side>.trace.ndjson`), log and report.
- On several IP addresses: push a branch, then `gh workflow run benchmark.yml --ref main -f candidate=<branch, SHA or PR number>`. Five runners each run `pnpm benchmark --base main` and a last job merges them and applies `contract/benchmark.json`: the candidate's live check passes on every runner, it is refused no more often than the base, and it runs at least 0.9 times as fast. Read the result with `gh run download <run id> -n benchmark-merged`.
- Pacing: `--sustained` (on the runners, `-f sustained=true`) adds the live check's sustained-load stage to each side: a default client's batch of 500 listings and 500 calendars, past the volume where Airbnb refuses an IP address that goes too fast. A pull request that changes `src/scheduler.ts`, `src/call.ts`, `src/client.ts` or `src/transport/` gets it on the runners without asking.

Iterate locally; benchmark on the runners once a change looks right. One run on one machine shows whether something works, not whether it is stable.

## Limits

These are enforced by repository settings and a required path-allowlist check, not only stated here.

You may edit how requests are built, how responses are parsed, request headers and the TLS fingerprint profile, fixtures (by recording them), and tests other than the live check. You may raise or lower the default pace and concurrency and change how requests are spaced in `src/scheduler.ts`, and change how they are retried in `src/call.ts`: callers' fetches should be as fast as Airbnb allows, and no faster.

You must not:

- edit any path in `contract/protected-paths.json`: `contract/`, the live-check code, the failure classifier, CI workflows, this file, CODEOWNERS, `package.json` and the lockfile (so no new dependencies);
- set the default request rate or concurrency above what Airbnb allows, or keep sending after a 429 or a `Retry-After` it has not waited out;
- add a proxy, rotate IP addresses, or solve or bypass a challenge. A client Airbnb refuses on purpose is the maintainer's decision;
- send headers or a fingerprint that a current browser would not send;
- skip, loosen or delete a test or check to make it pass;
- change a fixture without recording it from a live response in the same pull request, or re-record a product whose responses have not changed;
- open more than one pull request per issue at a time.