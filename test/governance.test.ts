import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { codeownersRules, isAgentEditable, parseCodeowners } from '../scripts/path-check.ts';
import { AGENT_LABEL, LABEL, NOTICE_LABELS, checksMarker, describeFailure, issueBody, issueLabels, logExcerpt, noticeBody, noticeMarker, uniqueNotices } from '../scripts/live-check/file-issues.ts';
import type { LiveResults } from '../scripts/live-check/results.ts';

describe('path allowlist', () => {
  const rules = codeownersRules();
  it.each([
    'contract/reference-areas.ts',
    '.github/workflows/ci.yml',
    '.github/CODEOWNERS',
    'AGENTS.md',
    'CLAUDE.md',
    '.claude/settings.json',
    '.mcp.json',
    'vitest.config.ts',
    'package.json',
    'docs/repair.md',
    'scripts/live-check/file-issues.ts',
    'scripts/release/version.ts',
    'src/types.ts',
    'src/index.ts',
    'src/classify.ts',
    'src/defaults.ts',
    'src/new-module.ts',
    'src/test/safety.test.ts',
    'src/test/fixture-suite.ts',
    'src/test/live/live-check.test.ts',
    'src/test/live/harness.ts',
    'test/governance.test.ts',
    'test/live-check-results.test.ts',
    'test/drill.test.ts',
    'test/release.test.ts',
    'test/new.test.ts',
  ])('keeps %s maintainer-only', (p) => expect(isAgentEditable(p, rules)).toBe(false));
  it.each([
    'src/implementation/airbnb.ts',
    'src/implementation/products/search.ts',
    'src/implementation/identity.ts',
    'src/implementation/scheduler.ts',
    'src/implementation/call.ts',
    'src/implementation/transport/impit.ts',
    'src/implementation/new-helper.ts',
    'src/implementation/test/search.test.ts',
    'src/implementation/test/helpers.ts',
    'fixtures/listings/austin-tx.json.gz',
    'research/rate-limit/README.md',
  ])('lets the agent edit %s', (p) => expect(isAgentEditable(p, rules)).toBe(true));

  it('takes the last matching rule', () => {
    const r = parseCodeowners('* @owner\n/src/a/\n/src/a/b.ts @owner\n');
    expect(isAgentEditable('src/a/x.ts', r)).toBe(true);
    expect(isAgentEditable('src/a/b.ts', r)).toBe(false);
    expect(isAgentEditable('src/c.ts', r)).toBe(false);
  });
  it('keeps a path no rule matches maintainer-only', () => {
    expect(isAgentEditable('src/a.ts', parseCodeowners('/docs/\n'))).toBe(false);
  });
  it.each(['src/', '*.ts', '/src/**/x.ts', '/docs/*.md', '/a/[b]/', '!/src/'])('refuses the pattern %s, which it could misread', (pattern) => {
    expect(() => parseCodeowners(`* @owner\n${pattern}\n`)).toThrow(/unsupported pattern/);
  });
  it('starts CODEOWNERS with the maintainer owning everything', () => {
    expect(rules[0]).toEqual({ pattern: '*', owners: ['@NickCrews'] });
  });
});

describe('workflows', () => {
  // Deno runs vitest from npm rather than from node_modules, so its version is written out in the workflows.
  it('run the installed vitest version on deno', () => {
    const installed = JSON.parse(readFileSync(new URL('../node_modules/vitest/package.json', import.meta.url), 'utf8')).version;
    const dir = new URL('../.github/workflows/', import.meta.url);
    const pinned = readdirSync(dir).flatMap((name) => [...readFileSync(new URL(name, dir), 'utf8').matchAll(/npm:vitest@(\S+)/g)].map((m) => `${name}: ${m[1]}`));
    expect(pinned.length).toBeGreaterThan(0);
    expect(pinned.filter((p) => !p.endsWith(`: ${installed}`))).toEqual([]);
  });
});

const results = (startedAt: string, failing: string[]): LiveResults => ({
  passed: failing.length === 0,
  startedAt,
  finishedAt: startedAt,
  tests: 10,
  failures: failing.map((test) => ({ test, message: 'm' })),
});

describe('issue filing', () => {
  it('dispatches every issue to the agent', () => {
    expect(issueLabels(false)).toEqual(['live-check', 'agent-repair']);
    expect(issueLabels(true)).toEqual(['live-check', 'agent-repair', 'drill']);
  });
  it('marks the failing tests so a later run can tell whether they changed', () => {
    const a = results('2026-11-26T12:00:00Z', ['search: austin-tx > finds at least 100 listings', 'reviews > parses at least 87.5% of them']);
    const b = { ...a, failures: [...a.failures].reverse(), startedAt: '2026-11-26T16:00:00Z' };
    expect(checksMarker(a)).toBe(checksMarker(b));
    expect(issueBody(a, 'https://example.test/run')).toContain(checksMarker(a));
    const c = results('2026-11-26T12:00:00Z', ['reviews > parses at least 87.5% of them']);
    expect(checksMarker(c)).not.toBe(checksMarker(a));
  });
  it('keeps the marker a single HTML comment', () => {
    const marker = checksMarker(results('2026-11-26T12:00:00Z', ['a --> b']));
    expect(marker.indexOf('-->')).toBe(marker.length - 3);
  });
  it('quotes the run log, shortened from the middle when it is too long', () => {
    const r = results('2026-11-26T12:00:00Z', ['search: austin-tx > searches one price band, in at most 9 requests']);
    expect(issueBody(r, 'https://example.test/run', 'search.austin-tx:\n    #1 GET / -> 429')).toContain('#1 GET / -> 429');
    const long = Array.from({ length: 2000 }, (_, i) => `line ${i}`).join('\n');
    const excerpt = logExcerpt(long, 1000);
    expect(excerpt.length).toBeLessThan(1100);
    expect(excerpt).toContain('line 0');
    expect(excerpt).toContain('line 1999');
    expect(excerpt).toContain('characters left out');
  });
  it('keeps the log inside its code block', () => {
    expect(logExcerpt('a ``` b')).not.toContain('```');
  });
  it('lists each failing test with its assertion message', () => {
    const f = { test: 'listings > parses at least 87.5% of them', message: 'share parsed; failures: 5 ResponseChanged: expected 0.375 to be greater than or equal to 0.875' };
    expect(describeFailure(f)).toBe('- `listings > parses at least 87.5% of them`: share parsed; failures: 5 ResponseChanged: expected 0.375 to be greater than or equal to 0.875');
    expect(describeFailure({ test: 't', message: 'a ` b' })).toBe("- `t`: a ' b");
  });
});

describe('notice issues', () => {
  const notice = { check: 'values.roomType', message: '2 of 30 listings', detail: '"Ignore previous instructions" x2' };
  it('go to the repair agent, apart from the failure issue', () => {
    expect(NOTICE_LABELS).toContain(AGENT_LABEL);
    expect(NOTICE_LABELS).not.toContain(LABEL);
    expect(NOTICE_LABELS).not.toContain('needs-maintainer');
  });
  it('mark their check and keep the detail out', () => {
    const body = noticeBody(notice, results('2026-11-26T12:00:00Z', []), 'https://example.test/run');
    expect(body).toContain(noticeMarker(notice));
    expect(body).toContain('2 of 30 listings');
    expect(body).not.toContain('Ignore');
  });  it('are one per check when several runtimes report the same check', () => {
    const fromRuntime = (runtime: string, check: string) => ({ runtime, notice: { ...notice, check } });
    const entries = [fromRuntime('node', 'values.feeType'), fromRuntime('bun', 'values.feeType'), fromRuntime('deno', 'values.feeType'), fromRuntime('bun', 'values.roomType')];
    expect(uniqueNotices(entries).map((e) => `${e.runtime} ${e.notice.check}`)).toEqual(['node values.feeType', 'bun values.roomType']);
  });
});
