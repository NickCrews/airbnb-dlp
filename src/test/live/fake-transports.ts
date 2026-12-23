/**
 * Transports for running the live check offline (LIVE_TRANSPORT), chosen by
 * LIVE_FAKE. Used by harness.test.ts.
 */
import type { Transport } from '../../types.ts';
import { fakeTransport } from '../../implementation/test/helpers.ts';

/** The safety net's response, as recorded from a GitHub runner. */
export const SAFETY_NET = {
  status: 401,
  headers: { 'x-airbnb-safety-net': 'True' },
  body: '{"error_code":401,"error":"authentication_required","error_message":"Please login to continue.","redirect_url":"/login?safety-net=true"}',
};

export default function transport(): Transport {
  switch (process.env.LIVE_FAKE) {
    // Airbnb refused the runner's IP address before the library sent anything.
    case 'refused-at-first-request':
      return fakeTransport(() => SAFETY_NET);
    // Airbnb served the run, then refused it.
    case 'blocked-later': {
      let served = 0;
      return fakeTransport(() => (served++ === 0 ? { status: 200, headers: {}, body: '{"data":{}}' } : SAFETY_NET));
    }
    default:
      throw new Error(`unknown LIVE_FAKE ${process.env.LIVE_FAKE}`);
  }
}
