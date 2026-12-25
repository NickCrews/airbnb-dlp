import { describe, expect, it } from 'vitest';
import { checkPricesAddUp, priceProblem } from './prices.ts';
import { loadFixtures } from '../load-fixtures.ts';

const price = (displayed: string, items: [string, string][], highlight?: [string, string]) => ({
  __typename: 'StructuredDisplayPrice',
  primaryLine: { __typename: 'QualifiedDisplayPriceLine', price: displayed, qualifier: 'for 5 nights' },
  explanationData: {
    priceDetails: [
      { items: items.map(([description, priceString]) => ({ description, priceString })) },
      ...(highlight ? [{ items: [{ __typename: 'HighlightExplanationLineItem', description: highlight[0], priceString: highlight[1] }] }] : []),
    ],
  },
});
const recording = (body: unknown) => ({
  recordedAt: '2026-12-05T00:00:00Z',
  request: { method: 'POST' as const, url: 'https://www.airbnb.com/api/v3/StaysSearch/x', headers: {}, body: null },
  response: { status: 200, headers: {}, body: JSON.stringify(body) },
});

describe('live check: prices add up', () => {
  it('accepts a price whose lines add up to the total Airbnb rounds up', () => {
    expect(priceProblem(price('$863', [['5 nights x $173.80', '$869.00'], ['Last-minute discount', '-$6.45']], ['Price after discount', '$862.55']))).toBeNull();
  });
  it('flags lines that do not add up to the displayed total', () => {
    expect(priceProblem(price('$241', [['2 nights x $120.50', '$241.00'], ['Cleaning fee', '$80.00']]))).toContain('lines add up to 321.00, displayed total is 241');
  });
  it('flags a price without exactly one nights line', () => {
    expect(priceProblem(price('$100', []))).toBe('0 nights lines and 0 monthly lines on a stay price');
    expect(priceProblem(price('$200', [['1 night x $100.00', '$100.00'], ['1 night x $100.00', '$100.00']]))).toBe('2 nights lines and 0 monthly lines on a stay price');
  });
  it('accepts a monthly price only with a monthly line', () => {
    const lines: [string, string][] = [['Average monthly price', '$3,539.02'], ['Monthly stay discount', '-$944.40']];
    expect(priceProblem({ ...price('$2,595', lines), displayPriceStyle: 'MONTHLY' })).toBeNull();
    expect(priceProblem(price('$2,595', lines))).toBe('0 nights lines and 1 monthly lines on a stay price');
    expect(priceProblem({ ...price('$200', [['2 nights x $100.00', '$200.00']]), displayPriceStyle: 'MONTHLY' })).toBe('1 nights lines and 0 monthly lines on a monthly price');
  });
  it('fails the run with a count, keeping the lines in the detail', () => {
    const body = { data: { results: [price('$863', [['5 nights x $172.60', '$863.00']]), price('$241', [['2 nights x $120.50', '$241.00'], ['Cleaning fee', '$80.00']])] } };
    const failures = checkPricesAddUp([recording(body), { ...recording(null), response: { status: 200, headers: {}, body: '<html>' } }]);
    expect(failures).toHaveLength(1);
    expect(failures[0]!.check).toBe('prices.addUp');
    expect(failures[0]!.message).toContain('1 of 2 prices');
    expect(failures[0]!.message).not.toContain('Cleaning fee');
    expect(failures[0]!.detail).toContain('Cleaning fee');
  });
  it('passes on every recorded fixture', async () => {
    const fixtures = await loadFixtures();
    expect(checkPricesAddUp(fixtures.flatMap((f) => f.recordings))).toEqual([]);
  });
});
