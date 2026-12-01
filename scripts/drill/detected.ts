/**
 * Whether the live check caught a drill's breakage: a failing test's message
 * names the error category the scenario expects.
 * `node scripts/drill/detected.ts <results.json> <scenario>` prints what it
 * found as a row of the run summary's table, and exits 1 when not detected.
 */
import { type LiveResults, readResults } from '../live-check/results.ts';
import { type Scenario, SCENARIOS } from './scenarios.ts';

export function detected(results: LiveResults, scenario: Scenario): boolean {
  return results.failures.some((f) => new RegExp(`\\b${scenario.expect}\\b`).test(f.message));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [path, name = ''] = process.argv.slice(2);
  const scenario = SCENARIOS[name];
  if (!path || !scenario) throw new Error('usage: detected.ts <results.json> <scenario>');
  const results = readResults(path);
  const found = results.failures.map((f) => `\`${f.test}\`: ${f.message.replaceAll('`', "'").replaceAll('|', '/')}`).join('<br>') || 'nothing';
  const ok = detected(results, scenario);
  console.log(`| live check finds it | ${ok ? 'pass' : 'FAIL'} | expected a failure naming ${scenario.expect}; failed: ${found} |`);
  process.exitCode = ok ? 0 : 1;
}
