import { describe, expect, it } from 'vitest';
import { parseBathrooms, parseBedrooms } from '../products/listing.ts';
import { parseRating, parseSearchListing } from '../products/search.ts';
import { decodeNodeId, nodeId, parseApiKey } from '../airbnb.ts';

describe('listing text', () => {
  it.each([
    ['2 bedrooms', 2],
    ['1 bedroom', 1],
    ['Studio', 0],
    ['Lots of rooms', null],
  ])('bedrooms %s', (text, count) => expect(parseBedrooms(text)).toBe(count));

  it.each([
    ['1.5 shared baths', 1.5, 'shared'],
    ['2 baths', 2, 'private'],
    ['1 private bath', 1, 'private'],
    ['1 dedicated bathroom', 1, 'dedicated'],
    ['Half-bath', 0.5, 'private'],
    ['Shared half-bath', 0.5, 'shared'],
    ['No bathroom', 0, null],
    ['Shared bathroom', null, 'shared'],
    ['Private attached bathroom', null, 'private'],
    ['Outdoor shower', null, null],
  ])('bathrooms %s', (text, count, access) => expect(parseBathrooms(text)).toEqual({ count, access }));
});

describe('helpers', () => {
  it('round-trips 19-digit node ids without precision loss', () => {
    expect(decodeNodeId(nodeId('DemandStayListing', '1602507228357075578'))).toBe('1602507228357075578');
    expect(decodeNodeId('RGVtYW5kVXNlcjo2NTQ5NzM5MjE=', 'DemandUser')).toBe('654973921');
    expect(decodeNodeId('RGVtYW5kVXNlcjo2NTQ5NzM5MjE=', 'DemandStayListing')).toBeNull();
    expect(decodeNodeId('not base64!')).toBeNull();
  });
  it('reads the API key from the homepage', () => expect(parseApiKey('x"api_config":{"key":"abc123","baseUrl":"/api"}')).toBe('abc123'));
});

describe('search card', () => {
  const card = {
    __typename: 'StaySearchResult',
    avgRatingLocalized: '4.96 (1,050)',
    badges: [{ loggingContext: { badgeType: 'GUEST_FAVORITE' } }],
    demandStayListing: {
      id: 'RGVtYW5kU3RheUxpc3Rpbmc6MTYwMjUwNzIyODM1NzA3NTU3OA==',
      location: { coordinate: { latitude: 61.2, longitude: -149.9 } },
      description: { name: { localizedStringWithTranslationPreference: 'Cozy cabin' } },
    },
    structuredDisplayPrice: {
      primaryLine: { __typename: 'DiscountedDisplayPriceLine', discountedPrice: '$936', originalPrice: '$1,100', qualifier: 'for 5 nights' },
      explanationData: { priceDetails: [{ items: [{ description: '5 nights x $187.20', priceString: '$936.00' }] }] },
    },
  };
  it('parses every field', () => {
    expect(parseSearchListing(card, 'USD')).toEqual({
      id: '1602507228357075578',
      name: 'Cozy cabin',
      location: { lat: 61.2, lng: -149.9 },
      rating: 4.96,
      reviewCount: 1050,
      badges: ['GUEST_FAVORITE'],
      price: {
        per: 'stay',
        total: { amount: 936, currency: 'USD' },
        nights: 5,
        items: [{ rawText: '5 nights x $187.20', amount: { amount: 936, currency: 'USD' }, type: 'nights', nights: 5, perNight: { amount: 187.2, currency: 'USD' } }],
      },
    });
  });
  it('skips results that are not stays', () => expect(parseSearchListing({ __typename: 'Ad' }, 'USD')).toBeNull());
  it('reads ratings with and without counts', () => {
    expect(parseRating('4.8')).toEqual({ rating: 4.8, reviewCount: null });
    expect(parseRating('New')).toEqual({ rating: null, reviewCount: null });
  });
});
