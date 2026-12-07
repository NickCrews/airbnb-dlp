/**
 * Search's amenity ids against Airbnb's filter panel. Each search response
 * carries the panel airbnb.com shows, and each amenity in it gives the id its
 * filter sends. An id we send that the panel no longer offers is a failure: a
 * caller filtering on it may get results Airbnb did not filter. An id the panel
 * offers that we lack is a notice: adding it changes the public contract.
 */
import { AMENITY_IDS } from '../../src/implementation/products/search.ts';
import { asArray, asString, isRecord, objects } from '../../src/implementation/json.ts';
import type { Recording } from '../../src/testing/index.ts';
import type { Failure } from './contract.ts';

/** Each amenity id in a search response's filter panel, with its label if it has one; null when there is no panel. */
export function panelAmenities(body: string): Map<number, string | null> | null {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return null;
  }
  const found = new Map<number, string | null>();
  for (const item of objects(json)) {
    if (!isRecord(item.searchParams)) continue;
    for (const param of asArray(item.searchParams.params)) {
      if (!isRecord(param) || param.key !== 'amenities') continue;
      const value = isRecord(param.value) ? asString(param.value.longValue) : null;
      if (value === null || !/^\d+$/.test(value)) continue;
      const label = isRecord(item.text) ? asString(item.text.title) : null;
      found.set(Number(value), found.get(Number(value)) ?? label);
    }
  }
  return found.size > 0 ? found : null;
}

export function isSearchResponse(r: Recording): boolean {
  return r.response.status === 200 && new URL(r.request.url).pathname.includes('/StaysSearch/');
}

export function checkAmenities(recordings: Recording[], ids: Record<string, number> = AMENITY_IDS): { failures: Failure[]; notices: Failure[] } {
  const searches = recordings.filter(isSearchResponse);
  if (searches.length === 0) return { failures: [], notices: [] };
  const panel = new Map<number, string | null>();
  for (const r of searches) {
    for (const [id, label] of panelAmenities(r.response.body) ?? []) panel.set(id, panel.get(id) ?? label);
  }
  if (panel.size === 0) {
    return {
      failures: [],
      notices: [{ category: 'ResponseChanged', check: 'amenities.panel', message: `none of ${searches.length} search responses has a filter panel with amenities, so search's amenity ids went unchecked` }],
    };
  }
  const failures: Failure[] = [];
  const notices: Failure[] = [];
  const gone = Object.entries(ids).filter(([, id]) => !panel.has(id));
  if (gone.length > 0) {
    failures.push({
      category: 'ResponseChanged',
      check: 'amenities.gone',
      message: `Airbnb's filter panel no longer offers ${gone.length} amenities search sends: ${gone.map(([name, id]) => `${name} (${id})`).join(', ')}`,
    });
  }
  const known = new Set(Object.values(ids));
  const added = [...panel].filter(([id]) => !known.has(id));
  if (added.length > 0) {
    notices.push({
      category: 'ResponseChanged',
      check: 'amenities.new',
      message: `Airbnb's filter panel offers ${added.length} amenities search does not: ids ${added.map(([id]) => id).join(', ')}`,
      detail: added.map(([id, label]) => `${id} ${JSON.stringify(label)}`).join(', '),
    });
  }
  return { failures, notices };
}
