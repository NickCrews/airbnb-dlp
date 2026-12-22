/**
 * The areas the live check searches and samples, and that `pnpm record`
 * records fixtures from. One of each kind of place the library has to handle:
 * a dense city, a large rural county, Hawaii and Alaska.
 */
import type { BBox } from '../src/types.ts';

export interface ReferenceArea {
  id: string;
  kind: 'dense' | 'rural' | 'hawaii' | 'alaska';
  bbox: BBox;
  /** Fewest listings a search of the area may find. */
  minListings: number;
}

export const REFERENCE_AREAS: ReferenceArea[] = [
  { id: 'austin-tx', kind: 'dense', bbox: { south: 30.2, west: -97.8, north: 30.33, east: -97.68 }, minListings: 100 },
  { id: 'brewster-county-tx', kind: 'rural', bbox: { south: 29.0, west: -103.8, north: 30.7, east: -102.4 }, minListings: 50 },
  { id: 'hilo-hi', kind: 'hawaii', bbox: { south: 19.6, west: -155.2, north: 19.8, east: -154.95 }, minListings: 100 },
  { id: 'anchorage-ak', kind: 'alaska', bbox: { south: 61.05, west: -150.05, north: 61.25, east: -149.65 }, minListings: 100 },
];

export function referenceArea(id: string): ReferenceArea {
  const area = REFERENCE_AREAS.find((a) => a.id === id);
  if (!area) throw new Error(`no reference area ${id}`);
  return area;
}
