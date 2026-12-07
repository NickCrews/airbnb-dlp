# Airbnb's rate limit

What is known about how Airbnb refuses an IP address that sends too many API requests, and the tools to measure it again. Nothing in `src/` or `test/` reads this directory: the client's pace in `src/implementation/scheduler.ts` is set from these findings, and the live check's sustained-load stage is what shows it still holds.

## The refusal

Airbnb's "safety net" answers every GraphQL operation with HTTP 401, the header `x-airbnb-safety-net: True` and the body `{"error_code":401,"error":"authentication_required","error_message":"Please login to continue.","redirect_url":"/login?safety-net=true"}`.

- It covers every operation tried (listings and calendars), with the same API key, a key fetched again from the homepage, and a new connection.
- `/rooms/<id>` pages and the homepage still return 200.
- None has cleared within 30 minutes, the longest anyone probed.
- It comes with no warning first, such as a 429.

So the client ends a call as `Blocked` at the first 401 (`src/implementation/call.ts`), and its pace has to stay below the limit rather than find it.

## What the experiments show

Each experiment ran on a GitHub runner of its own, so each had its own IP address.

- **Requests are counted per GraphQL operation.** Listings and calendars alternated at 20 a second ran 395 of each before a refusal, where either alone at that pace is refused at about 130.
- **A 5-minute window of about 1,265 requests per operation, within ±3% between IP addresses.** Steady paces from 4.25 to 9 a second were refused at 1,263 to 1,286 requests, 4.25 a second 298 s in. 4 a second sent 1,200 in every 300 s with no refusal.
- **A short window of about 120 to 140 requests within roughly 12 s, for steady paces.** 11 to 20 a second was refused within about 10 s, at 116 to 140 requests. 9 a second only ever reached the 5-minute window. 10 a second sits on the edge: one IP address was refused 22 s in, another lasted 40 s.
- **Bursts with pauses between them fit no simple model.** After a burst of 100 at 20 a second and a pause of 3.5 to 15.8 s, the second burst got 16, 30, 29, 170, 6, 35, 122, 136, 137 and 125 requests. The same plan repeated on another IP address disagreed: a 7.5 s pause let 170 through on one and 6 on another. No sliding, fixed or weighted window, and no token bucket, fits these together with the steady paces. The IP address's history, or a count kept separately at several edge servers, could explain it.
- **Some runner IP addresses arrive already refused**, before an experiment sends anything.
- **A default client passed every sustained batch.** That was 500 listings and 500 calendars (about 1,090 requests) on 5 runners, in each of five runs, at paces from 2 to 4.2 a second.

The runs, whose artifacts hold every request's timing and status:

| Run | What it measured |
| --- | --- |
| [46210458357](https://github.com/NickCrews/airbnb-dlp/actions/runs/46210458357) | sustained batches at 2 a second |
| [46211657863](https://github.com/NickCrews/airbnb-dlp/actions/runs/46211657863) | steady paces 2.5 to 10 a second; sustained batches |
| [46214531374](https://github.com/NickCrews/airbnb-dlp/actions/runs/46214531374) | steady paces 4.5 to 20 a second; sustained batches |
| [46217711656](https://github.com/NickCrews/airbnb-dlp/actions/runs/46217711656) | steady paces 4.25, 7 and 14 a second; sustained batches |
| [46220756341](https://github.com/NickCrews/airbnb-dlp/actions/runs/46220756341) | steady paces 7 and 20 a second; sustained batches at the current pace |
| [46239120848](https://github.com/NickCrews/airbnb-dlp/actions/runs/46239120848) | steady paces 9 to 12 a second; bursts with pauses; listings and calendars mixed |
| [46239870129](https://github.com/NickCrews/airbnb-dlp/actions/runs/46239870129) | bursts with pauses, repeated; calendars alone at 12 a second |
| [46240194898](https://github.com/NickCrews/airbnb-dlp/actions/runs/46240194898) | the 7.5 and 8.8 s pauses, repeated |

GitHub keeps a run's artifacts for 90 days.

Open questions:
- whether search and HTML pages count, and toward which operation;
- how long a refusal lasts;
- whether the count is per IP address, or per IP address and TLS fingerprint.

## The pace these give

A token bucket of 40 starts, refilled at 3.3 a second, with at most 8 requests in flight. That makes at most about 80 starts in any 12 s, two thirds of the short window, and about 1,030 in any 5 minutes, four fifths of the long one. Bursts are where the findings are least certain, so the bucket's burst stays small.

## Measuring it again

When the live check fails on the safety net, or its sustained-load stage fails, find out what changed by experiment:

1. Write plans (the format is in `scripts/experiment.ts`). Use fixed paces to find where refusals start, bursts with pauses between them to find a window's length, and mixed operations to find what shares a count.
2. Run them, each on a runner of its own:

   ```bash
   gh workflow run rate-limit.yml --ref main -f plans='[{"name":"pace-12","phases":[{"rps":12}],"maxSeconds":120}]'
   ```

   Every refused experiment leaves its runner's IP address refused for over 30 minutes, and runner IP addresses are shared, so run what answers the question and no more. Where IP addresses disagree, repeat a plan on several before drawing a conclusion.
3. Analyze, together with earlier runs:

   ```bash
   gh run download <run id> -D .rate-limit/<run id>
   node research/rate-limit/scripts/analyze.ts .rate-limit/<run id> .rate-limit/<earlier run id>
   ```

   For each window length, `analyze.ts` shows the most requests of one operation any IP address sent without a refusal, beside the counts at each refusal.
4. Update this README's findings and runs, then the pace in `src/implementation/scheduler.ts` and its bounds in `src/implementation/test/pace.test.ts`. A pull request that changes the pace runs the sustained-load stage on five runners in the benchmark.

## Files

| Path | What it is |
| --- | --- |
| `scripts/experiment.ts` | Runs one plan from this machine and logs every request |
| `scripts/analyze.ts` | What a set of experiments says about each window length |
| `scripts/lib.ts` | Listing ids from the fixtures, and window counts |
