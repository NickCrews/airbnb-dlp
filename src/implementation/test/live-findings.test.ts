import { describe, expect, it } from 'vitest';
import { parsePrice } from '../products/price.ts';
import { parseReviewCountLabel } from '../products/search.ts';
import { fakeTransport, ok, testClient } from './helpers.ts';

describe('price totals', () => {
  const price = (displayed: string, items: { __typename?: string; description: string; priceString: string }[]) => ({
    primaryLine: { price: displayed },
    explanationData: { priceDetails: [{ items }] },
  });
  it('sums the line items when they round to the displayed total', () => {
    const p = price('$309', [
      { description: '2 nights x $187.00', priceString: '$374.00' },
      { description: 'Special offer', priceString: '-$65.94' },
      { __typename: 'HighlightExplanationLineItem', description: 'Price after discount', priceString: '$308.06' },
    ]);
    expect(parsePrice(p, 'USD')).toMatchObject({ per: 'stay', total: { amount: 308.06 } });
  });
  it('treats a price whose lines do not add up to the displayed total as unreadable', () => {
    const p = price('$241', [
      { description: '2 nights x $120.50', priceString: '$241.00' },
      { description: 'Cleaning fee', priceString: '$80.00' },
    ]);
    expect(parsePrice(p, 'USD')).toBeNull();
  });
});

describe('search cards', () => {
  it('reads a review count from the accessibility label', () => {
    expect(parseReviewCountLabel('4.89 out of 5 average rating,  294 reviews')).toBe(294);
    expect(parseReviewCountLabel('4.74 out of 5 average rating')).toBeNull();
  });
});

describe('a removed listing on GraphQL products', () => {
  it('is NotFound, not RequestRejected', async () => {
    const t = fakeTransport(() =>
      ok(JSON.stringify({ errors: [{ message: 'Permission denied for id RGVtYW5kU3RheUxpc3Rpbmc6MQ==, with metadata: [...], path: /node, type: Query.Node' }], data: { node: null } })),
    );
    const { items } = await testClient(t).calendars(['1']).all();
    expect(!items[0]!.ok && items[0]!.error.category).toBe('NotFound');
  });
});
