import type { ListingId, PropertyGroup, PropertyType } from './types.ts';

/** Every RoomType: how much of a place the guest books. */
export const ROOM_TYPES = ['entire_home', 'private_room', 'shared_room', 'hotel_room'] as const;

/**
 * Every PropertyType: the values of Airbnb's propertyType enum the library
 * knows, lowercased. Airbnb's enum has more; a listing with one of those has a
 * null propertyType and the value in propertyTypeText.
 */
export const PROPERTY_TYPES = [
  'apartment',
  'bnb',
  'boutique_hotel',
  'bungalow',
  'cabin',
  'campsite',
  'chalet',
  'condominium',
  'cottage',
  'dome',
  'earthhouse',
  'farmstay',
  'guesthouse',
  'hostel',
  'hotel',
  'house',
  'loft',
  'nature_eco_lodge',
  'other',
  'private_suite',
  'rv',
  'serviced_apartment',
  'shipping_container',
  'tent',
  'tiny_house',
  'townhouse',
  'vacation_home',
  'villa',
  'yurt',
] as const;

/** Airbnb's numeric amenity ids, as its search filter panel uses them. */
export const AMENITIES: Record<string, number> = {
  wifi: 4,
  air_conditioning: 5,
  pool: 7,
  kitchen: 8,
  free_parking: 9,
  smoking_allowed: 11,
  gym: 15,
  breakfast: 16,
  hot_tub: 25,
  indoor_fireplace: 27,
  heating: 30,
  washer: 33,
  dryer: 34,
  smoke_alarm: 35,
  carbon_monoxide_alarm: 36,
  hair_dryer: 45,
  iron: 46,
  dedicated_workspace: 47,
  self_check_in: 51,
  tv: 58,
  ev_charger: 97,
  bbq_grill: 99,
  step_free_access: 110,
  wide_guest_entrance: 111,
  disabled_parking: 114,
  step_free_bedroom_access: 115,
  wide_bedroom_entrance: 116,
  step_free_bathroom_access: 120,
  wide_bathroom_entrance: 121,
  crib: 286,
  ceiling_hoist: 291,
  shower_grab_bar: 294,
  toilet_grab_bar: 295,
  step_free_shower: 296,
  shower_chair: 297,
  king_bed: 1000,
};

/** Search's l2 property type ids. */
export const PROPERTY_GROUP_IDS: Record<PropertyGroup, number> = {
  house: 1,
  guesthouse: 2,
  apartment: 3,
  hotel: 4,
};

const GROUPS: Partial<Record<PropertyType, PropertyGroup>> = {
  house: 'house',
  guesthouse: 'guesthouse',
  private_suite: 'guesthouse',
  apartment: 'apartment',
  condominium: 'apartment',
  hotel: 'hotel',
};

/**
 * house is 'house'; guesthouse and private_suite are 'guesthouse'; apartment and condominium are
 * 'apartment'; hotel is 'hotel'. Types in no group, such as dome, return null.
 */
export function propertyGroup(type: PropertyType): PropertyGroup | null {
  return GROUPS[type] ?? null;
}

export function listingUrl(id: ListingId): string {
  return `https://www.airbnb.com/rooms/${id}`;
}
