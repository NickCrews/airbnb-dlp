import type { ListingId } from './types.ts';

/** Every RoomType: how much of a place the guest books. */
export const ROOM_TYPES = ['entire_home', 'private_room', 'shared_room', 'hotel_room'] as const;

/**
 * Every PropertyType: the values of Airbnb's propertyType enum we have
 * accounted for, lowercased. Airbnb's enum has more; a listing with one of
 * those has a null propertyType and the value in propertyTypeText.
 */
export const PROPERTY_TYPES = [
  'apartment',
  'bnb',
  'boat',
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
  'tower',
  'townhouse',
  'vacation_home',
  'villa',
  'yurt',
] as const;

/** Every Amenity: the amenities search can filter on. */
export const AMENITIES = [
  'wifi',
  'air_conditioning',
  'pool',
  'kitchen',
  'free_parking',
  'smoking_allowed',
  'gym',
  'breakfast',
  'hot_tub',
  'indoor_fireplace',
  'heating',
  'washer',
  'dryer',
  'smoke_alarm',
  'carbon_monoxide_alarm',
  'hair_dryer',
  'iron',
  'dedicated_workspace',
  'self_check_in',
  'tv',
  'ev_charger',
  'bbq_grill',
  'step_free_access',
  'wide_guest_entrance',
  'disabled_parking',
  'step_free_bedroom_access',
  'wide_bedroom_entrance',
  'step_free_bathroom_access',
  'wide_bathroom_entrance',
  'crib',
  'ceiling_hoist',
  'shower_grab_bar',
  'toilet_grab_bar',
  'step_free_shower',
  'shower_chair',
  'king_bed',
] as const;

/**
 * Every KnownAmenity: some amenities a listing page shows, named so they can
 * be filtered on. Partial on purpose: Airbnb has hundreds of amenities, hosts
 * word them freely, and this names only commonly useful ones. A listing's
 * other amenities have a null `known`, and their code and title. A name also
 * in AMENITIES means the same amenity there.
 */
export const KNOWN_AMENITIES = [
  'wifi',
  'tv',
  'dedicated_workspace',
  'air_conditioning',
  'heating',
  'indoor_fireplace',
  'kitchen',
  'kitchenette',
  'refrigerator',
  'stove',
  'oven',
  'microwave',
  'dishwasher',
  'washer',
  'dryer',
  'private_entrance',
  'self_check_in',
  'elevator',
  'free_parking',
  'ev_charger',
  'pool',
  'hot_tub',
  'gym',
  'bbq_grill',
  'pets_allowed',
  'smoke_alarm',
  'carbon_monoxide_alarm',
] as const;

export function listingUrl(id: ListingId): string {
  return `https://www.airbnb.com/rooms/${id}`;
}
