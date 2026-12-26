import { describe, expect, it } from 'vitest';
import type { Listing, Review } from '../../types.ts';
import { closedSetNotices, fillFloor, fillRates } from './listing-fields.ts';

describe('fill rates', () => {
  const now = Date.parse('2026-11-26T12:00:00Z');
  const past = (rates: Record<string, number>, runs = 6) =>
    Array.from({ length: runs }, (_, i) => ({ startedAt: new Date(now - i * 4 * 3_600_000).toISOString(), rates }));
  it('uses the starting bar before a baseline exists', () => {
    expect(fillFloor('location', 0.9, [], now)).toEqual({ floor: 0.9, from: 'starting bar' });
    expect(fillFloor('location', 0.9, past({ location: 0.5 }, 5), now)).toEqual({ floor: 0.9, from: 'starting bar' });
  });
  it('uses the rolling baseline, less its tolerance, once a day of runs exists', () => {
    const bar = fillFloor('beds', 0.75, past({ beds: 0.6 }), now)!;
    expect(bar.from).toBe('baseline');
    expect(bar.floor).toBeCloseTo(0.45);
  });
  it('leaves out runs older than the baseline window', () => {
    const old = past({ beds: 0.6 }).map((r) => ({ ...r, startedAt: new Date(Date.parse(r.startedAt) - 15 * 86_400_000).toISOString() }));
    expect(fillFloor('beds', 0.75, old, now)).toEqual({ floor: 0.75, from: 'starting bar' });
  });
  it('keeps the starting bar for a field the baseline has no values for', () => {
    expect(fillFloor('locationSubtitle', 0.9, past({ beds: 0.6 }), now)).toEqual({ floor: 0.9, from: 'starting bar' });
  });
  it('checks a field without a starting bar only against its baseline', () => {
    expect(fillFloor('propertyType', undefined, [], now)).toBeNull();
    expect(fillFloor('propertyType', undefined, past({ propertyType: 0.95 }), now)?.from).toBe('baseline');
  });
  it('counts the location subtitle and verified flag', () => {
    const listing = (subtitle: string | null, verified: boolean | null) =>
      ({ id: '1', location: { lat: 0, lng: 0, exact: false, subtitle, verified }, photoUrls: [] }) as unknown as Listing;
    const listings = [
      listing('Hilo, Hawaii, United States', true),
      listing(null, false),
      listing('Austin, Texas, United States', null),
      listing('Alpine, Texas, United States', true),
      listing('Terlingua, Texas, United States', false),
    ];
    const rates = fillRates(listings);
    expect(rates['locationSubtitle']).toBe(0.8);
    expect(rates['locationVerified']).toBe(0.8);
  });
});


describe('closed sets', () => {
  const listing = (over: Partial<Listing>): Listing => ({
    id: '1',
    location: { lat: 0, lng: 0, exact: null, verified: null, subtitle: null },
    address: null,
    roomType: 'entire_home',
    roomTypeText: 'Entire home/apt',
    propertyType: 'house',
    propertyTypeText: 'HOUSE',
    guestCapacity: 2,
    beds: null,
    bedrooms: { count: 2, text: '2 bedrooms' },
    bathrooms: { count: 1, access: 'private', text: '1 bath' },
    registration: null,
    host: { id: '1', accountId: null, name: null, about: null, timeAsHost: null },
    cohosts: [],
    photoUrls: [],
    amenities: null,
    ...over,
  });
  it('passes recognised and missing values', () => {
    const listings = [
      listing({}),
      listing({ roomType: null, roomTypeText: null, propertyType: null, propertyTypeText: null, bedrooms: null, bathrooms: null }),
      listing({ bathrooms: { count: null, access: 'shared', text: 'Shared bathroom' } }),
    ];
    expect(closedSetNotices(listings)).toEqual([]);
  });
  it('notes a value Airbnb sends that the library maps to null, keeping the value out of the message', () => {
    const listings = [
      listing({ roomType: null, roomTypeText: 'Cave' }),
      listing({ roomType: null, roomTypeText: 'Cave' }),
      listing({ propertyType: null, propertyTypeText: 'TREEHOUSE' }),
      listing({ bathrooms: { count: null, access: null, text: '1 ensuite bath' } }),
      listing({ bedrooms: { count: null, text: 'Loft' } }),
    ];
    const notices = closedSetNotices(listings);
    expect(notices.map((f) => f.check)).toEqual(['values.roomType', 'values.propertyType', 'values.bedrooms', 'values.bathrooms']);
    expect(notices[0]!.message).toContain('2 of 5');
    expect(notices[0]!.message).not.toContain('Cave');
    expect(notices[0]!.detail).toBe('"Cave" x2');
  });
  it('notes price line items the library cannot name', () => {
    const usd = (amount: number) => ({ amount, currency: 'USD' });
    const prices = [
      {
        per: 'stay' as const,
        total: usd(95),
        nights: 1,
        items: [
          { rawText: '1 night x $120.00', amount: usd(120), type: 'nights' as const, nights: 1, perNight: usd(120) },
          { rawText: 'Holiday deal', amount: usd(-10), type: 'discount' as const, discountType: null },
          { rawText: 'Holiday deal', amount: usd(-10), type: 'discount' as const, discountType: null },
          { rawText: 'Long stay discount', amount: usd(-5), type: 'discount' as const, discountType: 'long-stay' as const },
        ],
      },
    ];
    const notices = closedSetNotices([], prices);
    expect(notices.map((f) => f.check)).toEqual(['values.discountType']);
    expect(notices[0]!.message).toContain('2 of 4 price line items');
    expect(notices[0]!.detail).toBe('"Holiday deal" x2');
  });
  it('notes review highlights the library cannot name', () => {
    const review = (highlight: Review['highlight']): Review => ({
      id: '1', createdAt: '2026-10-30T00:00:00Z', rating: 5, text: 'Great', language: 'en', response: null, highlight,
    });
    const notices = closedSetNotices([], [], [
      review(null),
      review({ rawText: 'Stayed one night', type: 'length', length: 'one-night' }),
      review({ rawText: 'Stayed over a month', type: 'length', length: null }),
      review({ rawText: 'Honeymoon', type: 'trip', trip: null }),
      review({ rawText: 'Stayed in winter', type: 'other' }),
    ]);
    expect(notices.map((f) => f.check)).toEqual(['values.stayLength', 'values.tripType', 'values.highlightType']);
    expect(notices[0]!.message).toContain('1 of 5 reviews');
    expect(notices[0]!.detail).toBe('"Stayed over a month" x1');
  });
});
