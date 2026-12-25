/**
 * Airbnb's StructuredDisplayPrice, which search cards and price quotes share:
 * a primary line with the displayed (rounded) amount and a breakdown of line items.
 * The amounts are for the whole stay, or per month when displayPriceStyle is MONTHLY.
 */
import { asArray, asRecord, asString, parseAmount } from '../json.ts';
import type { DiscountType, FeeType, LineItem, Money, Price } from '../../types.ts';

/**
 * The displayed amount from a price line. A DiscountedDisplayPriceLine has
 * discountedPrice, a QualifiedDisplayPriceLine has price, and an
 * OrderedDisplayPriceLine carries them on its orderedComponents.
 */
export function lineTotal(line: Record<string, unknown>): number | null {
  const parts = [line, ...asArray(line['orderedComponents']).map(asRecord)];
  for (const key of ['discountedPrice', 'price']) {
    for (const part of parts) {
      const amount = parseAmount(part[key]);
      if (amount !== null) return amount;
    }
  }
  return null;
}

/** Airbnb's wording for each discount, as rawText shows it. */
const DISCOUNT_TYPES: Record<string, DiscountType> = {
  'last-minute discount': 'last-minute',
  'long stay discount': 'long-stay',
  'weekly stay discount': 'weekly',
  'early booking discount': 'early-booking',
  'early bird discount': 'early-booking',
  'special offer': 'special-offer',
  'monthly stay discount': 'monthly',
  'airbnb monthly stay savings': 'airbnb-monthly',
};

/** Airbnb's wording for each fee, as rawText shows it. */
const FEE_TYPES: Record<string, FeeType> = {
  'resort fee': 'resort',
  'management fee': 'management',
};

const NIGHTS = /^(\d+)\s+nights?\s+x\s+(.+)$/i;
const MONTH = /^average monthly price$/i;

/**
 * One breakdown item, or null for a summary line ("Price after discount") or
 * an item without a description or amount.
 */
export function parseLineItem(raw: unknown, currency: string): LineItem | null {
  const it = asRecord(raw);
  // Summary lines repeat a subtotal of the items around them.
  if (it['__typename'] === 'HighlightExplanationLineItem') return null;
  const rawText = asString(it['description'])?.trim() ?? null;
  const amount = parseAmount(it['priceString']);
  if (rawText === null || amount === null) return null;
  const money = (n: number): Money => ({ amount: n, currency });
  const nights = NIGHTS.exec(rawText);
  if (nights) {
    const perNight = parseAmount(nights[2]);
    // A nights line can also carry originalPriceString: Airbnb's average rate for the
    // listing over the past 60 nights, shown for comparison. It is not part of this price.
    if (perNight !== null) return { rawText, amount: money(amount), type: 'nights', nights: Number(nights[1]), perNight: money(perNight) };
  }
  if (MONTH.test(rawText)) return { rawText, amount: money(amount), type: 'month' };
  const key = rawText.toLowerCase();
  // Airbnb marks discounts with their own item type, and their amounts are negative.
  if (amount < 0 || it['__typename'] === 'DiscountedExplanationLineItem') {
    return { rawText, amount: money(amount), type: 'discount', discountType: DISCOUNT_TYPES[key] ?? null };
  }
  if (/\bfee\b/i.test(rawText)) return { rawText, amount: money(amount), type: 'fee', feeType: FEE_TYPES[key] ?? null };
  return { rawText, amount: money(amount), type: 'other' };
}

/**
 * The price, or null when it cannot be read: it does not have exactly one base
 * item (a month item when Airbnb marks the price as monthly, a nights item
 * otherwise), or its items do not add up to the amount Airbnb displays.
 * Airbnb rounds the displayed amount up to whole units, so a sum within one
 * unit of it adds up.
 */
export function parsePrice(raw: unknown, currency: string): Price | null {
  const sdp = asRecord(raw);
  const items: LineItem[] = [];
  for (const group of asArray(asRecord(sdp['explanationData'])['priceDetails'])) {
    for (const item of asArray(asRecord(group)['items'])) {
      const parsed = parseLineItem(item, currency);
      if (parsed) items.push(parsed);
    }
  }
  const baseItems = items.filter((i) => i.type === 'nights' || i.type === 'month');
  const base = baseItems[0];
  const monthly = sdp['displayPriceStyle'] === 'MONTHLY';
  if (!base || baseItems.length !== 1 || (base.type === 'month') !== monthly) return null;
  const sum = Math.round(items.reduce((acc, i) => acc + i.amount.amount, 0) * 100) / 100;
  const displayed = lineTotal(asRecord(sdp['primaryLine']));
  if (displayed !== null && Math.abs(sum - displayed) >= 1) return null;
  const amount: Money = { amount: sum, currency };
  return base.type === 'month' ? { per: 'month', perMonth: amount, items } : { per: 'stay', total: amount, nights: base.nights, items };
}
