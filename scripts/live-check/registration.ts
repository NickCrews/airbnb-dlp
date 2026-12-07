/**
 * Whether the library still finds a listing's registration. Showing one
 * depends on local law and on each host, so most areas say nothing about the
 * parser. In the configured area nearly every listing shows one, so a parser
 * that stops finding it shows as a drop well below the minimum share.
 */
import type { Listing } from '../../src/types.ts';
import type { Thresholds } from '../contract.ts';
import type { Failure } from './report.ts';
import { MIN_SAMPLE } from './fill-rates.ts';

/** `listings` are the listings sampled in `t.registration.area`. */
export function checkRegistration(listings: Listing[], t: Thresholds): Failure[] {
  const { area, minShare } = t.registration;
  if (listings.length < MIN_SAMPLE) return [];
  const shown = listings.filter((l) => l.registration !== null).length;
  if (shown / listings.length >= minShare) return [];
  return [{
    category: 'ResponseChanged',
    check: `registration.${area}`,
    message: `${shown} of ${listings.length} listings have a registration (minimum share ${minShare})`,
  }];
}
