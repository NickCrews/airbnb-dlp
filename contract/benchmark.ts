/**
 * The bar a benchmarked implementation must clear. The benchmark runs the
 * live check (src/test/live/) on each implementation it compares and measures it
 * from the client's trace; an implementation completes when its live check
 * passes. Measured settings, not guesses about Airbnb's limit.
 */
export const BENCHMARK = {
  /** Runners, each with its own IP address. */
  runners: 5,
  /** The candidate must run at least this fraction of the base's speed. */
  minSpeedRatio: 0.9,
};
