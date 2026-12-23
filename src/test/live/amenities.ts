/**
 * Search's amenity ids against Airbnb's filter panel. Each search response
 * carries the panel airbnb.com shows, and each amenity in it gives the id its
 * filter sends. An id marked as in the panel that it no longer offers is a failure: a
 * caller filtering on it may get results Airbnb did not filter. An id the panel
 * offers that we lack is a notice: adding it changes the public contract.
 */
// The table's internal ids: this checks them against Airbnb.
import { _AMENITIES } from '../../amenities.ts';
import type { Recording } from '../../testing/index.ts';
import type { Finding } from './finding.ts';
import { isRecord, list, objects } from './json.ts';

/** The numbers of the amenities the panel should offer. */
export const PANEL_IDS: Record<string, number> = Object.fromEntries(_AMENITIES.filter((a) => a._inPanel).map((a) => [a.id, a._queryId]));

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
    for (const param of list(item.searchParams.params)) {
      if (!isRecord(param) || param.key !== 'amenities') continue;
      const value = isRecord(param.value) ? param.value['longValue'] : null;
      if (typeof value !== 'string' || !/^\d+$/.test(value)) continue;
      const title = isRecord(item['text']) ? item['text']['title'] : null;
      const label = typeof title === 'string' && title !== '' ? title : null;
      found.set(Number(value), found.get(Number(value)) ?? label);
    }
  }
  return found.size > 0 ? found : null;
}

export function isSearchResponse(r: Recording): boolean {
  return r.response.status === 200 && new URL(r.request.url).pathname.includes('/StaysSearch/');
}

export function checkAmenities(recordings: Recording[], ids: Record<string, number> = PANEL_IDS): { failures: Finding[]; notices: Finding[] } {
  const searches = recordings.filter(isSearchResponse);
  if (searches.length === 0) return { failures: [], notices: [] };
  const panel = new Map<number, string | null>();
  for (const r of searches) {
    for (const [id, label] of panelAmenities(r.response.body) ?? []) panel.set(id, panel.get(id) ?? label);
  }
  if (panel.size === 0) {
    return {
      failures: [],
      notices: [{ check: 'amenities.panel', message: `none of ${searches.length} search responses has a filter panel with amenities, so search's amenity ids went unchecked` }],
    };
  }
  const failures: Finding[] = [];
  const notices: Finding[] = [];
  const gone = Object.entries(ids).filter(([, id]) => !panel.has(id));
  if (gone.length > 0) {
    failures.push({
      check: 'amenities.gone',
      message: `Airbnb's filter panel no longer offers ${gone.length} amenities search sends: ${gone.map(([name, id]) => `${name} (${id})`).join(', ')}`,
    });
  }
  // The panel also shows the amenities a search filtered on, so one the table has is not news.
  const known = new Set([...Object.values(ids), ..._AMENITIES.map((a) => a._queryId)]);
  const added = [...panel].filter(([id]) => !known.has(id));
  if (added.length > 0) {
    notices.push({
      check: 'amenities.new',
      message: `Airbnb's filter panel offers ${added.length} amenities the library does not name: ids ${added.map(([id]) => id).join(', ')}`,
      detail: added.map(([id, label]) => `${id} ${JSON.stringify(label)}`).join(', '),
    });
  }
  return { failures, notices };
}
