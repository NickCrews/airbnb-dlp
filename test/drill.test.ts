import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SCENARIOS, matches } from '../scripts/drill/scenarios.ts';
import { detected } from '../scripts/drill/detected.ts';
import { drillBranchLine, parseDrillBranch } from '../scripts/live-check/file-issues.ts';
import { codeownersRules, isAgentEditable } from '../scripts/path-check.ts';

describe('drill scenarios', () => {
  // A scenario whose edit no longer matches the code would make every drill of it fail at setup.
  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    for (const edit of scenario.edits) {
      it(`${name} still applies to ${edit.file}`, () => {
        const text = readFileSync(new URL(`../${edit.file}`, import.meta.url), 'utf8');
        expect(matches(text, edit.from)).toBe(1);
      });
    }
  }
  it('every scenario breaks the code', () => {
    for (const s of Object.values(SCENARIOS)) expect(s.edits.length).toBeGreaterThan(0);
  });
  it('every scenario breaks code the agent may repair', () => {
    for (const s of Object.values(SCENARIOS)) for (const e of s.edits) expect(isAgentEditable(e.file, codeownersRules())).toBe(true);
  });
  it('is detected when a failing test names the expected category', () => {
    const results = (message: string) => ({ passed: false, startedAt: '', finishedAt: '', tests: 1, failures: [{ test: 'reviews > parses at least 87.5% of them', message }] });
    const scenario = SCENARIOS['stale-hash']!;
    expect(detected(results('share parsed; failures: 8 RequestRejected: expected 0 to be greater than or equal to 0.875'), scenario)).toBe(true);
    expect(detected(results('share parsed; failures: 8 ResponseChanged: expected 0 to be greater than or equal to 0.875'), scenario)).toBe(false);
  });
});

describe('drill issues', () => {
  it('name the repair branch in a line the agent workflow reads back', () => {
    expect(parseDrillBranch(`text\n\n${drillBranchLine('drill/123456')}\n`)).toBe('drill/123456');
    expect(parseDrillBranch(drillBranchLine('main'))).toBeNull();
    expect(parseDrillBranch('Repair branch: `drill/x; rm -rf /`')).toBeNull();
  });
  it('the drill scripts are maintainer-only', () => {
    expect(isAgentEditable('scripts/drill/scenarios.ts', codeownersRules())).toBe(false);
  });
});
