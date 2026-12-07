/**
 * Fields the library maps from Airbnb's values onto a closed set. A value Airbnb
 * sends that we haven't accounted for becomes null, which a consumer
 * cannot tell from a missing value. Each field with such values is a notice,
 * not a failure: a new wording of a value we have accounted for is a parser fix, but a new
 * value changes the public contract and waits for the maintainer, and the run
 * should not stay red meanwhile. The message gives field and count; the
 * values themselves go in detail.
 */
import type { LineItem, Listing, Price } from '../../src/types.ts';
import type { Thresholds } from '../contract.ts';
import type { Failure } from './report.ts';

/** For each field, Airbnb's value when the listing has one we haven't accounted for. */
const CLOSED_SETS: Record<string, (l: Listing) => string | null> = {
  roomType: (l) => (l.roomTypeText !== null && l.roomType === null ? l.roomTypeText : null),
  propertyType: (l) => (l.propertyTypeText !== null && l.propertyType === null ? l.propertyTypeText : null),
  bedrooms: (l) => (l.bedrooms !== null && l.bedrooms.count === null ? l.bedrooms.text : null),
  bathrooms: (l) => (l.bathrooms !== null && l.bathrooms.count === null && l.bathrooms.access === null ? l.bathrooms.text : null),
};

/** For each field, a price line item's text when the library could not name what kind of line it is. */
const PRICE_CLOSED_SETS: Record<string, (i: LineItem) => string | null> = {
  discountType: (i) => (i.type === 'discount' && i.discountType === null ? i.rawText : null),
  feeType: (i) => (i.type === 'fee' && i.feeType === null ? i.rawText : null),
  lineItemType: (i) => (i.type === 'other' ? i.rawText : null),
};

export function checkClosedSets(listings: Listing[], t: Thresholds, prices: Price[] = []): Failure[] {
  return [
    ...unaccounted(CLOSED_SETS, listings, 'listings', t),
    ...unaccounted(
      PRICE_CLOSED_SETS,
      prices.flatMap((p) => p.items),
      'price line items',
      t,
    ),
  ];
}

function unaccounted<T>(sets: Record<string, (x: T) => string | null>, values: T[], noun: string, t: Thresholds): Failure[] {
  const failures: Failure[] = [];
  for (const [field, unrecognised] of Object.entries(sets)) {
    const counts = new Map<string, number>();
    for (const v of values) {
      const text = unrecognised(v);
      if (text !== null) counts.set(text, (counts.get(text) ?? 0) + 1);
    }
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    if (total <= t.maxUnrecognisedValues) continue;
    failures.push({
      category: 'ResponseChanged',
      check: `values.${field}`,
      message: `${total} of ${values.length} ${noun} have a ${field} value we haven't accounted for (${counts.size} distinct)`,
      detail: [...counts].map(([text, n]) => `${JSON.stringify(text)} x${n}`).join(', '),
    });
  }
  return failures;
}
