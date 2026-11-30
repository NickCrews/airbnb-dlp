/**
 * Airbnb's safety net, live: listing requests at 20 a second until Airbnb
 * refuses one, then probes of what the refusal covers and how long it lasts.
 * The client ends a call at the first 401 (src/call.ts) because of what
 * these tests check. CHARACTERIZE_LASTS sets the last probe, in seconds after
 * the refusal (default 60); the live check's daily run probes for 600.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { header } from '../../src/classify.ts';
import { model, run, selected } from './live.ts';

const lastsSeconds = Number(process.env.CHARACTERIZE_LASTS ?? 60);

describe.runIf(selected('safety-net'))("Airbnb's safety net", () => {
  let result: Awaited<ReturnType<typeof run>>;
  beforeAll(async () => {
    result = await run({ name: 'safety-net', phases: [{ rps: 20 }], maxSeconds: 120, probes: [15, lastsSeconds] });
  }, (180 + lastsSeconds) * 1000);

  it('refuses a burst of listing requests', () => {
    expect(result.findings.refusal, 'no refusal within 120 s at 20 a second').not.toBeNull();
  });

  it('answers HTTP 401 with x-airbnb-safety-net: True and an authentication_required body', () => {
    const r = result.findings.refusal!;
    const [name, value] = model.refusal.header.split(':').map((p) => p.trim());
    expect(r.status).toBe(model.refusal.status);
    expect(header({ [name!]: r.safetyNet ?? '' }, name!)).toBe(value);
    expect(r.body).toMatch(/"error":"authentication_required"/);
  });

  it('refuses the same key, another operation, a key fetched again and a new connection, 15 s later', () => {
    const p = result.findings.probes.find((x) => x.afterMs === 15_000)!;
    expect({ sameKey: p.sameKey, otherOperation: p.otherOperation, freshKey: p.freshKey, newTransport: p.newTransport }).toEqual({ sameKey: 401, otherOperation: 401, freshKey: 401, newTransport: 401 });
  });

  it('still serves HTML pages and the homepage', () => {
    const p = result.findings.probes.find((x) => x.afterMs === 15_000)!;
    expect({ roomsPage: p.roomsPage, homepage: p.homepage }).toEqual({ roomsPage: 200, homepage: 200 });
  });

  it(`still refuses ${lastsSeconds} s after the refusal`, () => {
    const p = result.findings.probes.find((x) => x.afterMs === lastsSeconds * 1000)!;
    expect(p, 'the probe did not run').toBeDefined();
    expect(p.sameKey).toBe(401);
  });
});
