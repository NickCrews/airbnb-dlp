/**
 * Checks Airbnb's price objects, read straight from the recorded responses,
 * against what the library's Price type relies on: each price has exactly one
 * nights line, and its line items add up to the total Airbnb displays. Airbnb
 * rounds the displayed total up to whole units, so a sum within one unit of it
 * adds up.
 *
 * The check reads the raw responses rather than the library's output, so it
 * tests Airbnb's data and not the parser: when a price fails it, the library
 * reports that price as unreadable (a null card price, a ResponseChanged quote),
 * and the other checks only see it once enough prices fail.
 */
import type { Recording } from '../../src/testing/index.ts';
import type { Failure } from './contract.ts';

/** Examples kept in the failure's detail. */
const MAX_EXAMPLES = 5;

const NIGHTS = /^\d+\s+nights?\s+x\s/i;

/** "$1,234.50" is 1234.5 and "-$6.45" is -6.45; null when there is no number. */
function amount(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replaceAll(',', '').trim();
  const match = /\d+(?:\.\d+)?/.exec(cleaned);
  if (!match) return null;
  const n = Number(match[0]);
  return cleaned.startsWith('-') || cleaned.startsWith('−') ? -n : n;
}

type Json = Record<string, unknown>;
const isJson = (x: unknown): x is Json => typeof x === 'object' && x !== null && !Array.isArray(x);
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

/** Every StructuredDisplayPrice in a parsed response body. */
function* displayPrices(root: unknown): Generator<Json> {
  if (Array.isArray(root)) {
    for (const x of root) yield* displayPrices(x);
  } else if (isJson(root)) {
    if (root['__typename'] === 'StructuredDisplayPrice') {
      yield root;
      return;
    }
    for (const x of Object.values(root)) yield* displayPrices(x);
  }
}

/** The displayed total: on the primary line, or on one of its orderedComponents. */
function displayedTotal(line: unknown): number | null {
  const parts = [line, ...list(isJson(line) ? line['orderedComponents'] : null)].filter(isJson);
  for (const key of ['discountedPrice', 'price']) {
    for (const part of parts) {
      const n = amount(part[key]);
      if (n !== null) return n;
    }
  }
  return null;
}

/** Why a price breaks the library's assumptions, or null when it holds them. */
export function priceProblem(price: Json): string | null {
  const items = list(isJson(price['explanationData']) ? price['explanationData']['priceDetails'] : null)
    .flatMap((group) => list(isJson(group) ? group['items'] : null))
    .filter(isJson)
    // Summary lines repeat a subtotal of the items around them.
    .filter((item) => item['__typename'] !== 'HighlightExplanationLineItem')
    .map((item) => ({ text: typeof item['description'] === 'string' ? item['description'] : '', amount: amount(item['priceString']) }))
    .filter((item): item is { text: string; amount: number } => item.amount !== null);
  const nightsLines = items.filter((i) => NIGHTS.test(i.text)).length;
  if (nightsLines !== 1) return `${nightsLines} nights lines`;
  const displayed = displayedTotal(price['primaryLine']);
  if (displayed === null) return null;
  const sum = Math.round(items.reduce((acc, i) => acc + i.amount, 0) * 100) / 100;
  if (Math.abs(displayed - sum) >= 1) return `lines add up to ${sum.toFixed(2)}, displayed total is ${displayed}: ${items.map((i) => `${i.text} ${i.amount}`).join('; ')}`;
  return null;
}

export function checkPricesAddUp(recordings: Recording[]): Failure[] {
  let prices = 0;
  const problems: string[] = [];
  for (const r of recordings) {
    let body: unknown;
    try {
      body = JSON.parse(r.response.body);
    } catch {
      continue;
    }
    for (const price of displayPrices(body)) {
      prices++;
      const problem = priceProblem(price);
      if (problem !== null) problems.push(problem);
    }
  }
  if (problems.length === 0) return [];
  return [
    {
      category: 'ResponseChanged',
      check: 'prices.addUp',
      message: `${problems.length} of ${prices} prices do not have exactly one nights line, or their lines do not add up to the displayed total`,
      detail: problems.slice(0, MAX_EXAMPLES).join(' | '),
    },
  ];
}
