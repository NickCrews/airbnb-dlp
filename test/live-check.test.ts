import { describe, expect, it } from 'vitest';
import { bookableStays } from '../src/index.ts';
import { liveCheck } from '../scripts/live-check/check.ts';
import { createClient, fakeTransport } from '../src/implementation/test/helpers.ts';

/** The safety net's response, as recorded from a GitHub runner. */
const SAFETY_NET = {
  status: 401,
  headers: { 'x-airbnb-safety-net': 'True' },
  body: '{"error_code":401,"error":"authentication_required","error_message":"Please login to continue.","redirect_url":"/login?safety-net=true"}',
};

describe('the live check', () => {
  it('reports a runner whose IP address is refused at the first API request as such, not as a block the library caused', async () => {
    const { report } = await liveCheck({
      lib: {
        // The real clock: the run ends at its second request, before it would wait for anything.
        createClient,
        bookableStays,
        impitTransport: () => fakeTransport(() => SAFETY_NET),
      },
      small: true,
      sustained: true,
      history: [],
      print: () => {},
    });
    expect(report.passed).toBe(false);
    expect(report.failures.map((f) => f.check)).toEqual(['runner.refused']);
  });

  it('reports a safety net that comes after served API requests as the run blocked', async () => {
    let served = 0;
    const { report } = await liveCheck({
      lib: {
        createClient,
        bookableStays,
        impitTransport: () => fakeTransport(() => (served++ === 0 ? { status: 200, headers: {}, body: '{"data":{}}' } : SAFETY_NET)),
      },
      small: true,
      history: [],
      print: () => {},
    });
    expect(report.failures).toMatchObject([{ category: 'Blocked', message: 'Airbnb blocked the run' }]);
  });
});
