import { describe, expect, it } from 'vitest';
import { safeToday } from '../dates.ts';
import { bookableStays, listingUrl } from '../public.ts';

describe('listingUrl', () => {
  it('builds listing URLs', () => expect(listingUrl('1602507228357075578')).toBe('https://www.airbnb.com/rooms/1602507228357075578'));
});

describe('safeToday', () => {
  it('uses yesterday in UTC as today', () => expect(safeToday(Date.UTC(2026, 0, 1, 3))).toBe('2025-12-31'));
});

describe('bookableStays', () => {
  const day = (date: string, o: Partial<{ available: boolean; checkInAllowed: boolean; checkOutAllowed: boolean; minNights: number; maxNights: number }> = {}) => ({
    date,
    available: true,
    checkInAllowed: true,
    checkOutAllowed: true,
    minNights: 1,
    maxNights: 30,
    ...o,
  });
  it('applies minimum nights, check-in and check-out rules, in order', () => {
    const cal = {
      id: '1',
      days: [
        day('2026-12-01', { checkInAllowed: false }),
        day('2026-12-02', { minNights: 2, maxNights: 3 }),
        day('2026-12-03'),
        day('2026-12-04', { checkOutAllowed: false }),
        day('2026-12-05', { available: false }),
        day('2026-12-06', { available: false }),
      ],
    };
    const stays = [...bookableStays(cal, '2026-12-01')].map((s) => `${s.checkIn}/${s.checkOut}`);
    expect(stays).toEqual(['2026-12-02/2026-12-05', '2026-12-03/2026-12-05', '2026-12-04/2026-12-05']);
  });
  it('is lazy', () => {
    const days = Array.from({ length: 365 }, (_, i) => day(new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10), { maxNights: 365 }));
    const first = bookableStays({ id: '1', days }, '2027-01-01')[Symbol.iterator]().next();
    expect(first.value).toEqual({ id: '1', checkIn: '2027-01-01', checkOut: '2027-01-02' });
  });
});
