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
  'casa_particular',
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

export function listingUrl(id: ListingId): string {
  return `https://www.airbnb.com/rooms/${id}`;
}
