import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isProtected, protectedPatterns } from '../scripts/path-check.ts';
import { AGENT_LABEL, LABEL, NOTICE_LABELS, checksMarker, describeFailure, issueBody, issueLabels, logExcerpt, noticeBody, noticeMarker } from '../scripts/live-check/file-issues.ts';
import type { LiveResults } from '../scripts/live-check/results.ts';
import { closedSetNotices, fillFloor, fillRates } from './live/listing-fields.ts';
import type { Listing } from '../src/types.ts';

describe('path allowlist', () => {
  const patterns = protectedPatterns();
  it.each(['contract/reference-areas.ts', 'test/live/live-check.test.ts', 'vitest.config.ts', '.github/workflows/ci.yml', 'AGENTS.md', 'package.json', 'src/classify.ts', 'scripts/live-check/file-issues.ts', '.github/CODEOWNERS', 'scripts/release/version.ts', 'docs/release.md'])(
    'protects %s',
    (p) => expect(isProtected(p, patterns)).toBe(true),
  );
  it.each(['src/products/search.ts', 'src/airbnb.ts', 'fixtures/listings/austin-tx.json.gz', 'test/search.test.ts', 'src/products/listing.ts', 'src/identity.ts', 'src/transport/impit.ts', 'src/scheduler.ts'])(
    'lets the agent edit %s',
    (p) => expect(isProtected(p, patterns)).toBe(false),
  );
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
  });
});

describe('fill rates', () => {
  const now = Date.parse('2026-11-26T12:00:00Z');
  const past = (rates: Record<string, number>, runs = 6) =>
    Array.from({ length: runs }, (_, i) => ({ startedAt: new Date(now - i * 4 * 3_600_000).toISOString(), rates }));
  it('uses the starting bar before a baseline exists', () => {
    expect(fillFloor('location', 0.9, [], now)).toEqual({ floor: 0.9, from: 'starting bar' });
    expect(fillFloor('location', 0.9, past({ location: 0.5 }, 5), now)).toEqual({ floor: 0.9, from: 'starting bar' });
  });
  it('uses the rolling baseline, less its tolerance, once a day of runs exists', () => {
    const bar = fillFloor('beds', 0.75, past({ beds: 0.6 }), now)!;
    expect(bar.from).toBe('baseline');
    expect(bar.floor).toBeCloseTo(0.45);
  });
  it('leaves out runs older than the baseline window', () => {
    const old = past({ beds: 0.6 }).map((r) => ({ ...r, startedAt: new Date(Date.parse(r.startedAt) - 15 * 86_400_000).toISOString() }));
    expect(fillFloor('beds', 0.75, old, now)).toEqual({ floor: 0.75, from: 'starting bar' });
  });
  it('keeps the starting bar for a field the baseline has no values for', () => {
    expect(fillFloor('locationSubtitle', 0.9, past({ beds: 0.6 }), now)).toEqual({ floor: 0.9, from: 'starting bar' });
  });
  it('checks a field without a starting bar only against its baseline', () => {
    expect(fillFloor('propertyType', undefined, [], now)).toBeNull();
    expect(fillFloor('propertyType', undefined, past({ propertyType: 0.95 }), now)?.from).toBe('baseline');
  });
  it('counts the location subtitle and verified flag', () => {
    const listing = (subtitle: string | null, verified: boolean | null) =>
      ({ id: '1', location: { lat: 0, lng: 0, exact: false, subtitle, verified }, photoUrls: [] }) as unknown as Listing;
    const listings = [
      listing('Hilo, Hawaii, United States', true),
      listing(null, false),
      listing('Austin, Texas, United States', null),
      listing('Alpine, Texas, United States', true),
      listing('Terlingua, Texas, United States', false),
    ];
    const rates = fillRates(listings);
    expect(rates['locationSubtitle']).toBe(0.8);
    expect(rates['locationVerified']).toBe(0.8);
  });
});

describe('closed sets', () => {
  const listing = (over: Partial<Listing>): Listing => ({
    id: '1',
    location: null,
    address: null,
    roomType: 'entire_home',
    roomTypeText: 'Entire home/apt',
    propertyType: null,
    guestCapacity: null,
    beds: null,
    bedrooms: { count: 2, text: '2 bedrooms' },
    bathrooms: { count: 1, access: 'private', text: '1 bath' },
    registration: null,
    host: null,
    photoUrls: [],
    ...over,
  });
  it('passes recognised and missing values', () => {
    const listings = [
      listing({}),
      listing({ roomType: null, roomTypeText: null, bedrooms: null, bathrooms: null }),
      listing({ bathrooms: { count: null, access: 'shared', text: 'Shared bathroom' } }),
    ];
    expect(closedSetNotices(listings)).toEqual([]);
  });
  it('notes a value Airbnb sends that the library maps to null, keeping the value out of the message', () => {
    const listings = [
      listing({ roomType: null, roomTypeText: 'Cave' }),
      listing({ roomType: null, roomTypeText: 'Cave' }),
      listing({ bathrooms: { count: null, access: null, text: '1 ensuite bath' } }),
      listing({ bedrooms: { count: null, text: 'Loft' } }),
    ];
    const notices = closedSetNotices(listings);
    expect(notices.map((n) => n.check)).toEqual(['values.roomType', 'values.bedrooms', 'values.bathrooms']);
    expect(notices[0]!.message).toContain('2 of 4');
    expect(notices[0]!.message).not.toContain('Cave');
    expect(notices[0]!.detail).toBe('"Cave" x2');
  });
});
