/**
 * Whether the library still finds a listing's registration. Showing one
 * depends on local law and on each host, so most areas say nothing about the
 * parser. In the configured area nearly every listing shows one, so a parser
 * that stops finding it shows as a drop well below the minimum share.
 */
import type { Listing } from '../../src/types.ts';
import type { Failure, Thresholds } from './contract.ts';
import { MIN_SAMPLE } from './fill-rates.ts';

/** A hotel room has no short-term-rental registration. */
export const isHotelRoom = (l: Listing) => l.roomType === 'hotel_room' || l.propertyType === 'hotel';

/** `listings` are the listings sampled in `t.registration.area`. */
export function checkRegistration(listings: Listing[], t: Thresholds): Failure[] {
  const { area, minShare } = t.registration;
  const counted = listings.filter((l) => !isHotelRoom(l));
  if (counted.length < MIN_SAMPLE) return [];
  const shown = counted.filter((l) => l.registration !== null).length;
  if (shown / counted.length >= minShare) return [];
  return [{
    category: 'ResponseChanged',
    check: `registration.${area}`,
    message: `${shown} of ${counted.length} listings other than hotel rooms have a registration (minimum share ${minShare})`,
  }];
}
