/**
 * What a check that reads many values reports: a failure, or a notice, which
 * does not fail the run but needs triage. The live check writes each notice
 * to notices/<check>.json, which scripts/live-check/ reads.
 */
export interface Finding {
  check: string;
  /** Names and counts, safe to publish in an issue. */
  message: string;
  /** The values themselves, which hosts or Airbnb wrote: kept in the run's output, never in an issue. */
  detail?: string;
}
