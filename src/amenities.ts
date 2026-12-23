/**
 * Amenities: the one table that search filters, listing results and the public
 * constants are all derived from. Fields starting with _ are internal: only
 * what src/public.ts exports is the API.
 */

/**
 * Partial on purpose: Airbnb has hundreds of amenities, and this names only
 * commonly useful ones.
 *
 * - _queryId: the number search sends to filter on it. Airbnb filters on any
 *   amenity's number, not only those its filter panel offers, and returns
 *   nothing for a number it does not know.
 * - _resultPattern: matches its code (ListingAmenity.code) on a listing page.
 *   Null when listing pages do not show it among their amenities.
 * - _inPanel: whether Airbnb's search filter panel offers it, which the live
 *   check verifies.
 *
 * The two sides usually share a number, but one search filter can cover several
 * listing-page amenities.
 */
export const _AMENITIES = [
  { id: 'wifi', title: 'Wifi', description: 'Wireless internet for guests.', _queryId: 4, _resultPattern: /_4$/ as RegExp, _inPanel: true },
  { id: 'air_conditioning', title: 'Air conditioning', description: 'Any cooling system, from central air to a window unit.', _queryId: 5, _resultPattern: /_5$/ as RegExp, _inPanel: true },
  { id: 'pool', title: 'Pool', description: 'A pool guests can use: private or shared, and possibly seasonal.', _queryId: 7, _resultPattern: /_7$/ as RegExp, _inPanel: true },
  { id: 'kitchen', title: 'Kitchen', description: 'A space where guests can cook their own meals. Whether it is private to the listing is not said.', _queryId: 8, _resultPattern: /_8$/ as RegExp, _inPanel: true },
  { id: 'free_parking', title: 'Free parking on premises', description: 'Free parking at the property. Street and off-premises parking do not count.', _queryId: 9, _resultPattern: /_9$/ as RegExp, _inPanel: true },
  { id: 'smoking_allowed', title: 'Smoking allowed', description: 'Guests may smoke.', _queryId: 11, _resultPattern: /_11$/ as RegExp, _inPanel: true },
  { id: 'gym', title: 'Gym', description: 'A gym guests can use: private, or shared in the building.', _queryId: 15, _resultPattern: /_15$/ as RegExp, _inPanel: true },
  { id: 'breakfast', title: 'Breakfast', description: 'Breakfast is offered, free or for purchase.', _queryId: 16, _resultPattern: /_16$/ as RegExp, _inPanel: true },
  { id: 'hot_tub', title: 'Hot tub', description: 'A hot tub guests can use, private or shared.', _queryId: 25, _resultPattern: /_25$/ as RegExp, _inPanel: true },
  { id: 'indoor_fireplace', title: 'Indoor fireplace', description: 'A fireplace inside, of any fuel.', _queryId: 27, _resultPattern: /_27$/ as RegExp, _inPanel: true },
  { id: 'heating', title: 'Heating', description: 'Any heating, from central heating to a portable heater.', _queryId: 30, _resultPattern: /_30$/ as RegExp, _inPanel: true },
  { id: 'washer', title: 'Washer', description: 'A clothes washer guests can use: in the unit or the building, free or paid.', _queryId: 33, _resultPattern: /_33$/ as RegExp, _inPanel: true },
  { id: 'dryer', title: 'Dryer', description: 'A clothes dryer guests can use: in the unit or the building, free or paid.', _queryId: 34, _resultPattern: /_34$/ as RegExp, _inPanel: true },
  { id: 'smoke_alarm', title: 'Smoke alarm', description: 'The host reports a smoke alarm.', _queryId: 35, _resultPattern: /_35$/ as RegExp, _inPanel: true },
  { id: 'carbon_monoxide_alarm', title: 'Carbon monoxide alarm', description: 'The host reports a carbon monoxide alarm.', _queryId: 36, _resultPattern: /_36$/ as RegExp, _inPanel: true },
  { id: 'hair_dryer', title: 'Hair dryer', description: 'A hair dryer for guests.', _queryId: 45, _resultPattern: /_45$/ as RegExp, _inPanel: true },
  { id: 'iron', title: 'Iron', description: 'A clothes iron for guests.', _queryId: 46, _resultPattern: /_46$/ as RegExp, _inPanel: true },
  { id: 'dedicated_workspace', title: 'Dedicated workspace', description: 'A desk or table for working at.', _queryId: 47, _resultPattern: /_47$/ as RegExp, _inPanel: true },
  { id: 'self_check_in', title: 'Self check-in', description: 'Guests can let themselves in, such as with a keypad, lockbox or building staff.', _queryId: 51, _resultPattern: /_51$/ as RegExp, _inPanel: true },
  { id: 'tv', title: 'TV', description: 'A television of any kind.', _queryId: 58, _resultPattern: /_1$/ as RegExp, _inPanel: true },
  { id: 'ev_charger', title: 'EV charger', description: 'A charger for electric vehicles at the property.', _queryId: 97, _resultPattern: /_97$/ as RegExp, _inPanel: true },
  { id: 'bbq_grill', title: 'BBQ grill', description: 'An outdoor grill, private or shared.', _queryId: 99, _resultPattern: /_99$/ as RegExp, _inPanel: true },
  { id: 'step_free_access', title: 'Step-free access', description: 'The guest entrance has no steps.', _queryId: 110, _resultPattern: null, _inPanel: true },
  { id: 'wide_guest_entrance', title: 'Wide guest entrance', description: 'The guest entrance is wide enough for a wheelchair.', _queryId: 111, _resultPattern: null, _inPanel: true },
  { id: 'disabled_parking', title: 'Disabled parking spot', description: 'An accessible parking spot.', _queryId: 114, _resultPattern: null, _inPanel: true },
  { id: 'step_free_bedroom_access', title: 'Step-free bedroom access', description: 'A bedroom can be reached without steps.', _queryId: 115, _resultPattern: null, _inPanel: true },
  { id: 'wide_bedroom_entrance', title: 'Wide bedroom entrance', description: 'A bedroom entrance is wide enough for a wheelchair.', _queryId: 116, _resultPattern: null, _inPanel: true },
  { id: 'step_free_bathroom_access', title: 'Step-free bathroom access', description: 'A bathroom can be reached without steps.', _queryId: 120, _resultPattern: null, _inPanel: true },
  { id: 'wide_bathroom_entrance', title: 'Wide bathroom entrance', description: 'A bathroom entrance is wide enough for a wheelchair.', _queryId: 121, _resultPattern: null, _inPanel: true },
  { id: 'crib', title: 'Crib', description: 'A crib, or a pack ’n play or travel crib.', _queryId: 286, _resultPattern: /_(?:71|72)$/ as RegExp, _inPanel: true },
  { id: 'ceiling_hoist', title: 'Ceiling or mobile hoist', description: 'A hoist for lifting a guest.', _queryId: 291, _resultPattern: null, _inPanel: true },
  { id: 'shower_grab_bar', title: 'Shower grab bar', description: 'A fixed grab bar in the shower.', _queryId: 294, _resultPattern: null, _inPanel: true },
  { id: 'toilet_grab_bar', title: 'Toilet grab bar', description: 'A fixed grab bar by the toilet.', _queryId: 295, _resultPattern: null, _inPanel: true },
  { id: 'step_free_shower', title: 'Step-free shower', description: 'A shower that can be entered without a step.', _queryId: 296, _resultPattern: null, _inPanel: true },
  { id: 'shower_chair', title: 'Shower or bath chair', description: 'A chair for the shower or bath.', _queryId: 297, _resultPattern: null, _inPanel: true },
  { id: 'king_bed', title: 'King bed', description: 'At least one king-size bed.', _queryId: 1000, _resultPattern: null, _inPanel: true },
  { id: 'pets_allowed', title: 'Pets allowed', description: 'Guests may bring pets, possibly for a fee.', _queryId: 12, _resultPattern: /_12$/ as RegExp, _inPanel: false },
  { id: 'elevator', title: 'Elevator', description: 'The building has an elevator.', _queryId: 21, _resultPattern: /_21$/ as RegExp, _inPanel: false },
  { id: 'private_entrance', title: 'Private entrance', description: "Guests have their own entrance, separate from the host's or other guests'.", _queryId: 57, _resultPattern: /_57$/ as RegExp, _inPanel: false },
  { id: 'microwave', title: 'Microwave', description: 'A microwave for guests.', _queryId: 89, _resultPattern: /_89$/ as RegExp, _inPanel: false },
  { id: 'refrigerator', title: 'Refrigerator', description: 'A full refrigerator. Airbnb lists a mini fridge as a different amenity.', _queryId: 91, _resultPattern: /_91$/ as RegExp, _inPanel: false },
  { id: 'dishwasher', title: 'Dishwasher', description: 'A dishwasher for guests.', _queryId: 92, _resultPattern: /_92$/ as RegExp, _inPanel: false },
  { id: 'oven', title: 'Oven', description: 'An oven for guests.', _queryId: 95, _resultPattern: /_95$/ as RegExp, _inPanel: false },
  { id: 'stove', title: 'Stove', description: 'A stove or cooktop of any fuel, including a hot plate.', _queryId: 96, _resultPattern: /_96$/ as RegExp, _inPanel: false },
  { id: 'kitchenette', title: 'Kitchenette', description: 'A small or partial kitchen. Airbnb lists it as a different amenity from a kitchen.', _queryId: 145, _resultPattern: /_145$/ as RegExp, _inPanel: false },
] as const;

type AmenityEntry = (typeof _AMENITIES)[number];
/** An amenity this library has a name for, from a partial list. Search can filter on every one. See AMENITIES. */
export type Amenity = AmenityEntry['id'];
/** An Amenity that listing pages show among their amenities. The rest can only be searched for. */
export type ListedAmenity = Extract<AmenityEntry, { _resultPattern: RegExp }>['id'];

/** Every Amenity. Partial on purpose: Airbnb has hundreds more. */
export const AMENITIES: readonly Amenity[] = _AMENITIES.map((a) => a.id);

export interface AmenityInfo {
  title: string;
  /** What having the amenity means. */
  description: string;
  /** Whether listing pages show it. When false, only search can say whether a listing has it. */
  listed: boolean;
}

/** What each Amenity means. */
export const AMENITY_INFO: Readonly<Record<Amenity, AmenityInfo>> = Object.fromEntries(
  _AMENITIES.map((a) => [a.id, { title: a.title, description: a.description, listed: a._resultPattern !== null }]),
) as Record<Amenity, AmenityInfo>;
