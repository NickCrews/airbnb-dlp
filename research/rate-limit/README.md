# Airbnb's rate limit

How Airbnb refuses one IP address that sends too many API requests, what is known about it, and the tools to measure it again.

## The refusal

Airbnb's "safety net" answers every GraphQL operation with HTTP 401, the header `x-airbnb-safety-net: True` and the body `"error":"authentication_required","error_message":"Please login to continue."`. A fresh API key or a new connection does not help, HTML pages and the homepage still load, and no refusal has cleared within 30 minutes. Nothing within a call clears it, so the client ends the call as `Blocked` (`src/call.ts`), and its pace has to stay below the limit.

## What is known

`model.json` is the current model, and the source of the numbers: each window's length, limit and tolerance, the refusal's signal, what the live check expects of its measurements, the observations the model does not explain, and the open questions. In short:

- Requests are counted per GraphQL operation: listings and calendars each have their own allowance.
- A long window of 5 minutes, and a short window of about 12 seconds for steady paces, each with a limit that varies by a few percent between IP addresses.
- Bursts with pauses between them do not follow any simple window: the same plan gives different results on different IP addresses.
- Some runner IP addresses arrive already refused, before an experiment sends anything.

`observations.json` holds every measurement the model rests on, one IP address each, with what each probe after a refusal got. Only `scripts/record.ts` writes it. `test/rate-limit-model.test.ts` checks that the model agrees with every observation it does not list as unexplained, and `test/refusal.test.ts` that a default client's starts stay below 85% of each window's lowest measured limit.

The client's pace is set by `DEFAULT_BUCKET_CAPACITY`, `DEFAULT_BUCKET_REFILL_PER_SECOND` and `DEFAULT_CONCURRENCY` in `src/scheduler.ts`. What callers are promised is `contract/sustained-load.json`, which only the maintainer changes: a default client's sustained batch (`scripts/sustained-load.ts`) passes on every runner at the minimum pace.

## Characterization tests

`test/characterization/` checks the claims the code rests on against airbnb.com itself, each case on an IP address of its own:

| Case | What it checks |
| --- | --- |
| `safety-net` | 20 listing requests a second are refused with the 401, header and body above; 15 s later the same key, a calendar request, a key fetched again and a new connection are refused while `/rooms` pages and the homepage load; it still refuses at the last probe |
| `short-window` | one operation at 20 a second is refused at about the model's short-window limit |
| `long-window` | one operation at 7 a second is refused at about the model's 5-minute limit |
| `per-operation` | listings and calendars, 8 a second each, go well past the short-window limit together |

Each case leaves its IP address refused for longer than 30 minutes, so `pnpm test` skips them. Run one with `CHARACTERIZE=<case> pnpm exec vitest run test/characterization/`; `CHARACTERIZE_OUT` receives its experiment outputs, which `scripts/record.ts` can record.

The live check runs a default client's sustained batch every time. Scheduled runs, and pull requests that change the characterization, also run every case; the 08:17 run probes the safety net for 10 minutes. `scripts/characterization-report.ts` files a failed sustained batch as a live-check failure and a failed characterization test as a notice.

## Measuring it again

When the live check fails on the rate limit or files a `characterization.*` notice, find out what changed by experiment:

1. Write plans in `experiments.json` (the format is in `scripts/experiment.ts`): fixed paces to find where refusals start, bursts with pauses between them to find a window's length, mixed operations to find what shares a count.
2. Run them, each on a runner of its own: `gh workflow run rate-limit.yml --ref main` (optionally `-f names=...` or `-f plans='<json>'`), or push the plans in a pull request, which runs them. Every refused experiment leaves its runner's IP address refused for over 30 minutes, and runner IP addresses are shared, so run what answers the question and no more. Where IP addresses disagree, repeat a plan on several before drawing a conclusion.
3. Record and analyze:

   ```bash
   gh run download <run id> -D .rate-limit/<run id>
   node research/rate-limit/scripts/record.ts --run <run id> .rate-limit/<run id>
   node research/rate-limit/scripts/analyze.ts
   ```

   `analyze.ts` shows, for each window length, the most requests of one operation any IP address sent without a refusal beside the counts at each refusal.
4. Update `model.json` to agree with the observations, the characterization tests to check what is now true, then the pace in `src/scheduler.ts`. Pushing a pace change runs the sustained-load test on five runners (`sustained-load.yml`).

## Files

| Path | What it is |
| --- | --- |
| `model.json` | The current model; edited by hand as the observations change |
| `observations.json` | Every measurement; written only by `scripts/record.ts` |
| `experiments.json` | The plans `rate-limit.yml` runs |
| `scripts/experiment.ts` | Runs one plan and logs every request |
| `scripts/record.ts` | Adds a run's measurements to `observations.json` |
| `scripts/analyze.ts` | What the observations say about each window length |
| `scripts/lib.ts` | Listing ids from the fixtures, and window counts |
