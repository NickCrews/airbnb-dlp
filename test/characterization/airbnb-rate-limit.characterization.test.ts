/**
 * How Airbnb counts an IP address's requests before its safety net refuses
 * it, live, against the windows in research/rate-limit/model.json. The
 * client's pace (src/scheduler.ts) rests on these. Each case refuses its IP
 * address, so each runs only when named in CHARACTERIZE (see ./live.ts).
 */
import { describe, expect, it } from 'vitest';
import { windowCounts } from '../../research/rate-limit/scripts/lib.ts';
import { longWindow, run, selected, shortWindow } from './live.ts';

const low = (w: { limit: number; tolerance: number }) => w.limit * (1 - w.tolerance);
const high = (w: { limit: number; tolerance: number }) => w.limit * (1 + w.tolerance);

describe('how Airbnb counts requests', () => {
  it.runIf(selected('short-window'))(`refuses one operation at 20 a second within the short window: about ${shortWindow.limit} in ${shortWindow.seconds} s`, async () => {
    const { findings, sends } = await run({ name: 'short-window', phases: [{ rps: 20 }], maxSeconds: 120, probes: [] });
    expect(findings.refusal, 'no refusal within 120 s').not.toBeNull();
    const counts = windowCounts(sends, [shortWindow.seconds]);
    expect(counts.atRefusal![shortWindow.seconds]).toBeGreaterThanOrEqual(low(shortWindow));
    expect(counts.maxAccepted[shortWindow.seconds]).toBeLessThanOrEqual(high(shortWindow));
  }, 180_000);

  it.runIf(selected('long-window'))(`refuses one operation at 7 a second within the long window: about ${longWindow.limit} in ${longWindow.seconds} s`, async () => {
    const { findings, sends } = await run({ name: 'long-window', phases: [{ rps: 7 }], maxSeconds: longWindow.seconds + 60, probes: [] });
    expect(findings.refusal, `no refusal within ${longWindow.seconds + 60} s`).not.toBeNull();
    const counts = windowCounts(sends, [longWindow.seconds]);
    expect(counts.atRefusal![longWindow.seconds]).toBeGreaterThanOrEqual(low(longWindow));
    expect(counts.maxAccepted[longWindow.seconds]).toBeLessThanOrEqual(high(longWindow));
  }, (longWindow.seconds + 120) * 1000);

  it.runIf(selected('per-operation'))('counts each operation apart: listings and calendars, 8 a second each, go well past the short window together', async () => {
    const { findings, sends } = await run({ name: 'per-operation', phases: [{ rps: 16, operations: ['listing', 'calendar'] }], maxSeconds: 60, probes: [] });
    const accepted = findings.refusal ? findings.refusal.afterRequests - 1 : sends.length;
    expect(accepted).toBeGreaterThan(2 * high(shortWindow));
    expect(windowCounts(sends, [shortWindow.seconds]).maxAccepted[shortWindow.seconds]).toBeLessThanOrEqual(high(shortWindow));
  }, 120_000);
});
