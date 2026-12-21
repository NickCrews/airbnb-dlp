import { describe, expect, it } from 'vitest';
import { parseLineItem, parsePrice } from '../products/price.ts';

const usd = (amount: number) => ({ amount, currency: 'USD' });
const item = (description: string, priceString: string, extra: Record<string, unknown> = {}) => parseLineItem({ description, priceString, ...extra }, 'USD');

describe('price line items', () => {
  it('reads a nights line', () => {
    expect(item('5 nights x $173.80', '$869.00')).toEqual({ rawText: '5 nights x $173.80', amount: usd(869), type: 'nights', nights: 5, perNight: usd(173.8) });
  });
  it("leaves out Airbnb's comparison rate on a nights line", () => {
    expect(item('5 nights x $86.40', '$432.00', { __typename: 'DiscountedExplanationLineItem', originalPriceString: '$532.50' })).toEqual({
      rawText: '5 nights x $86.40',
      amount: usd(432),
      type: 'nights',
      nights: 5,
      perNight: usd(86.4),
    });
  });
  it('names each discount Airbnb uses', () => {
    const named = (text: string) => item(text, '-$10.00', { __typename: 'DiscountedExplanationLineItem' });
    expect(named('Last-minute discount')).toMatchObject({ type: 'discount', discountType: 'last-minute' });
    expect(named('Long stay discount')).toMatchObject({ type: 'discount', discountType: 'long-stay' });
    expect(named('Weekly stay discount')).toMatchObject({ type: 'discount', discountType: 'weekly' });
    expect(named('Early booking discount')).toMatchObject({ type: 'discount', discountType: 'early-booking' });
    expect(named('Early bird discount')).toMatchObject({ type: 'discount', discountType: 'early-booking' });
    expect(named('Special offer')).toMatchObject({ type: 'discount', discountType: 'special-offer', amount: usd(-10) });
  });
  it('keeps a discount with unknown wording as a discount with a null discountType', () => {
    expect(item('Holiday deal', '-$5.00')).toMatchObject({ type: 'discount', discountType: null });
  });
  it('reads fees, naming the ones it knows', () => {
    expect(item('Resort fee', '$131.30')).toMatchObject({ type: 'fee', feeType: 'resort', amount: usd(131.3) });
    expect(item('Management fee', '$50.00')).toMatchObject({ type: 'fee', feeType: 'management', amount: usd(50) });
    expect(item('Cleaning fee', '$80.00')).toMatchObject({ type: 'fee', feeType: null });
  });
  it('reports an unrecognised positive line as other', () => {
    expect(item('Taxes', '$40.00')).toEqual({ rawText: 'Taxes', amount: usd(40), type: 'other' });
  });
  it('skips summary lines and lines without an amount', () => {
    expect(item('Price after discount', '$862.55', { __typename: 'HighlightExplanationLineItem' })).toBeNull();
    expect(item('Free cancellation', 'Included')).toBeNull();
  });
});

describe('prices', () => {
  it('includes a listed resort fee in the total', () => {
    const p = parsePrice(
      {
        primaryLine: { __typename: 'OrderedDisplayPriceLine', orderedComponents: [{ discountedPrice: '$848' }, { qualifier: 'for 5 nights' }] },
        explanationData: { priceDetails: [{ items: [{ description: '5 nights x $143.20', priceString: '$716.00' }, { description: 'Resort fee', priceString: '$131.30' }] }] },
      },
      'USD',
    );
    expect(p?.total).toEqual(usd(847.3));
    expect(p?.nights).toBe(5);
    expect(p?.items.map((i) => i.type)).toEqual(['nights', 'fee']);
  });
  it('totals a discount on a card whose price line does not mark it', () => {
    const p = parsePrice(
      {
        primaryLine: { __typename: 'QualifiedDisplayPriceLine', price: '$863', qualifier: 'for 5 nights' },
        explanationData: {
          priceDetails: [
            { items: [{ description: '5 nights x $173.80', priceString: '$869.00' }, { __typename: 'DiscountedExplanationLineItem', description: 'Last-minute discount', priceString: '-$6.45' }] },
            { items: [{ __typename: 'HighlightExplanationLineItem', description: 'Price after discount', priceString: '$862.55' }] },
          ],
        },
      },
      'USD',
    );
    expect(p?.total).toEqual(usd(862.55));
    expect(p?.items.map((i) => i.type)).toEqual(['nights', 'discount']);
  });
  it('is null without exactly one nights line', () => {
    expect(parsePrice({ primaryLine: { price: '$100', qualifier: 'for 1 night' } }, 'USD')).toBeNull();
    expect(parsePrice({}, 'USD')).toBeNull();
  });
});
