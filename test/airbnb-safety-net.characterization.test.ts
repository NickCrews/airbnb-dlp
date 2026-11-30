/**
 * Airbnb's safety net, as recorded in research/rate-limit/observations.json:
 * how it refuses an IP address, what it covers, and how long it lasts. The
 * client ends a call at the first 401 (src/call.ts) because of what these
 * tests check. The live check's scheduled measurements probe the same things
 * (research/rate-limit/scripts/compare.ts), so a change upstream files a
 * notice; recording that run then fails these tests until the code and the
 * claims here agree with it again.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Observations } from '../research/rate-limit/scripts/record.ts';

const { observations } = JSON.parse(readFileSync(new URL('../research/rate-limit/observations.json', import.meta.url), 'utf8')) as Observations;
const label = (o: { name: string; run: string }) => `${o.name}@${o.run.split('/').pop()}`;
/** Refusals of experiments, which send nothing but their plan. A default client's sustained batches have no refusals. */
const refused = observations.filter((o) => o.refusal && o.kind !== 'client');
const probes = refused.flatMap((o) => o.probes.map((p) => ({ ...p, by: label(o) })));
/** Probes taken while the refusal still held. */
const whileRefused = probes.filter((p) => p.sameKey === 401);

describe("Airbnb's safety net", () => {
  it('has refusals and probes to check', () => {
    expect(refused.length).toBeGreaterThanOrEqual(20);
    expect(whileRefused.length).toBeGreaterThanOrEqual(20);
  });

  it('answers HTTP 401 with x-airbnb-safety-net: True and an authentication_required body', () => {
    for (const o of refused) {
      expect(o.refusal!.status, label(o)).toBe(401);
      expect(o.refusal!.safetyNet, label(o)).toBe('True');
      expect(o.refusal!.body, label(o)).toMatch(/"error":"authentication_required"/);
    }
  });

  it('refuses another operation, a key fetched again from the homepage, and a new connection', () => {
    for (const p of whileRefused) {
      expect(p.otherOperation, `${p.by} +${p.afterSeconds} s: calendar`).toBe(401);
      expect(p.freshKey, `${p.by} +${p.afterSeconds} s: fresh key`).toBe(401);
      expect(p.newTransport, `${p.by} +${p.afterSeconds} s: new transport`).toBe(401);
    }
  });

  it('still serves HTML pages and the homepage', () => {
    for (const p of whileRefused) {
      expect(p.roomsPage, `${p.by} +${p.afterSeconds} s: /rooms page`).toBe(200);
      expect(p.homepage, `${p.by} +${p.afterSeconds} s: homepage`).toBe(200);
    }
  });

  it('has not cleared within 30 minutes on any IP address probed that long, nor within 10 on any probed that long', () => {
    expect(refused.filter((o) => o.clearedAfterSeconds !== null).map(label)).toEqual([]);
    expect(refused.filter((o) => (o.refusedStillAfterSeconds ?? 0) >= 1800).length).toBeGreaterThanOrEqual(5);
    expect(refused.filter((o) => (o.refusedStillAfterSeconds ?? 0) >= 600).length).toBeGreaterThanOrEqual(10);
  });
});
