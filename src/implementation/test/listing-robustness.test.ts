/**
 * The listing parser against a real recorded StaysPdpSections response,
 * altered the ways Airbnb's response could change: fields are found by key
 * name and shape, so renamed wrappers and moved sections must not break them.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { _AMENITIES } from '../../amenities.ts';
import { isMissingListing, parseListing } from '../products/listing.ts';
import type { Listing } from '../../types.ts';
import { MarkerMissingError, ShapeError } from '../parse-errors.ts';

const fixture = JSON.parse(gunzipSync(readFileSync(new URL('../../../fixtures/listings/anchorage-ak.json.gz', import.meta.url))).toString());
const body = (fixture.recordings as { request: { url: string }; response: { body: string } }[]).find((r) =>
  r.request.url.includes('/StaysPdpSections/'),
)!.response.body;
const id = fixture.inputs[0] as string;
const parse = (text: string) => parseListing(id, JSON.parse(text));
const baseline = parse(body);

describe('listing parser', () => {
  it('reads every field from the recorded response', () => {
    expect(baseline.roomType).not.toBeNull();
    expect(baseline.roomTypeText).not.toBeNull();
    expect(baseline.propertyType).not.toBeNull();
    expect(baseline.propertyTypeText).not.toBeNull();
    expect(baseline.guestCapacity).toBeGreaterThan(0);
    expect(baseline.amenities!.length).toBeGreaterThan(0);
    expect(baseline.host.timeAsHost).not.toBeNull();
    expect(baseline.photoUrls.length).toBeGreaterThan(0);
  });

  it('keeps a room type we have not accounted for as text', () => {
    const changed = parse(body.replaceAll(`"roomType":${JSON.stringify(baseline.roomTypeText)}`, '"roomType":"Treehouse room"'));
    expect(changed.roomType).toBeNull();
    expect(changed.roomTypeText).toBe('Treehouse room');
  });

  it('lowercases a property type we have accounted for and keeps one we have not as text', () => {
    expect(baseline.propertyType).toBe(baseline.propertyTypeText!.toLowerCase());
    const changed = parse(body.replaceAll(`"propertyType":${JSON.stringify(baseline.propertyTypeText)}`, '"propertyType":"TREEHOUSE"'));
    expect(changed.propertyType).toBeNull();
    expect(changed.propertyTypeText).toBe('TREEHOUSE');
  });

  it('reads the location subtitle and verified flag', () => {
    expect(baseline.location.subtitle).toBe('Anchorage, Alaska, United States');
    expect(baseline.location.verified).toBe(false);
  });

  it('fills the hosts, subtitle and verified flag on every recorded listing', () => {
    const dir = new URL('../../../fixtures/listings/', import.meta.url);
    const parsed: Listing[] = [];
    for (const name of readdirSync(dir)) {
      const fx = JSON.parse(gunzipSync(readFileSync(new URL(name, dir))).toString());
      const recordings = (fx.recordings as { request: { url: string }; response: { body: string } }[]).filter((r) => r.request.url.includes('/StaysPdpSections/'));
      recordings.forEach((r, i) => {
        const response = JSON.parse(r.response.body);
        if (!isMissingListing([response])) parsed.push(parseListing(fx.inputs[i] as string, response));
      });
    }
    expect(parsed.length).toBeGreaterThanOrEqual(8);
    for (const l of parsed) {
      expect(l.location.subtitle, l.id).toMatch(/\S/);
      expect(typeof l.location.verified, l.id).toBe('boolean');
      expect(l.host.id, l.id).toMatch(/^\d+$/);
      expect(l.host.accountId, l.id).toMatch(/^\d+$/);
      expect(l.host.accountId, l.id).not.toBe(l.host.id);
      expect(l.host.name, l.id).toMatch(/\S/);
    }
    expect(parsed.flatMap((l) => l.cohosts).filter((c) => c.name).length).toBeGreaterThan(0);
  });

  it('takes the verified flag from the location, not from the host', () => {
    const changed = parse(body.replace(/("verificationDetails":\{[^{}]*"isVerified":)false/, '$1true'));
    expect(changed.location.verified).toBe(true);
    expect(changed.host).toEqual(baseline.host);
  });

  it('survives a renamed wrapper around the verified flag', () => {
    const changed = parse(body.replaceAll('"verificationDetails"', '"locationVerification"'));
    expect(changed.location).toEqual(baseline.location);
  });

  it('survives a renamed exact-location flag', () => {
    const changed = parse(body.replaceAll('"isExactLocation"', '"hasExactLocation"'));
    expect(changed.location).toEqual(baseline.location);
  });

  it('survives renamed wrappers around the sections', () => {
    const changed = parse(body.replaceAll('"stayProductDetailPage"', '"stayPdp"').replaceAll('"presentation"', '"viewer"'));
    expect(changed).toEqual(baseline);
  });

  it('reads every amenity, in order and without the listing id', () => {
    const groups = JSON.parse(body).data.node.pdpPresentation.amenities.seeAllAmenitiesGroups as { amenities: { title: string }[] }[];
    expect(baseline.amenities!.map((a) => a.title)).toEqual(groups.flatMap((g) => g.amenities.map((a) => a.title)));
    expect(baseline.amenities!.filter((a) => a.code.includes(id))).toEqual([]);
    expect(baseline.amenities).toContainEqual({ id: 'kitchen', code: 'pdp_v3_kitchen_dining_8', title: 'Kitchen', available: true });
  });

  it('survives a renamed amenity list', () => {
    expect(parse(body.replaceAll('"seeAllAmenitiesGroups"', '"allAmenityGroups"')).amenities).toEqual(baseline.amenities);
  });

  /** The amenities of the recorded listing with its amenity list replaced. */
  const amenitiesOf = (groups: unknown) => {
    const response = JSON.parse(body);
    response.data.node.pdpPresentation.amenities.seeAllAmenitiesGroups = groups;
    return parseListing(id, response).amenities;
  };

  it('names the amenities it knows by number, whatever the category or title, and leaves the rest null', () => {
    const item = (code: string, title: string, available = true) => ({ id: `${code}_${id}-0`, title, available });
    const parsed = amenitiesOf([
      { title: 'All', amenities: [
        item('pdp_v3_kitchen_dining_96', 'Viking gas stove'),
        item('pdp_v3_family_72', 'Pack ’n play/Travel crib'),
        item('null_145', 'Kitchenette'),
        item('pdp_v3_services_12', 'Pets allowed'),
        item('pdp_v3_scenic_view_12', 'Mountain view'),
        item('pdp_v3_kitchen_dining_672', 'Wine glasses'),
        { id: `toiletries_${id}`, title: 'Toiletries', available: true },
      ] },
      { title: 'Not included', amenities: [item('pdp_unavailable_8', 'Kitchen', false)] },
    ]);
    expect(parsed).toEqual([
      { id: 'stove', code: 'pdp_v3_kitchen_dining_96', title: 'Viking gas stove', available: true },
      { id: 'crib', code: 'pdp_v3_family_72', title: 'Pack ’n play/Travel crib', available: true },
      { id: 'kitchenette', code: 'null_145', title: 'Kitchenette', available: true },
      { id: 'pets_allowed', code: 'pdp_v3_services_12', title: 'Pets allowed', available: true },
      { id: null, code: 'pdp_v3_scenic_view_12', title: 'Mountain view', available: true },
      { id: null, code: 'pdp_v3_kitchen_dining_672', title: 'Wine glasses', available: true },
      { id: null, code: 'toiletries', title: 'Toiletries', available: true },
      { id: 'kitchen', code: 'pdp_unavailable_8', title: 'Kitchen', available: false },
    ]);
  });

  it('tells an empty amenity list from one it could not read, and never falls back to the preview', () => {
    expect(amenitiesOf([])).toEqual([]);
    expect(amenitiesOf(undefined)).toBeNull();
    expect(amenitiesOf([{ amenities: [{ name: 'Kitchen' }] }])).toBeNull();
  });

  it('reads each code as at most one amenity, and no two amenities share an id or a search number', () => {
    for (let n = 0; n <= 10_000; n++) {
      expect(_AMENITIES.filter((a) => a._resultPattern?.test(`pdp_v3_services_${n}`)).length, `code number ${n}`).toBeLessThanOrEqual(1);
    }
    expect(new Set(_AMENITIES.map((a) => a.id)).size).toBe(_AMENITIES.length);
    expect(new Set(_AMENITIES.map((a) => a._queryId)).size).toBe(_AMENITIES.length);
  });

  /** The recorded listing with its node altered. */
  const altered = (alter: (node: Record<string, unknown>) => void) => {
    const response = JSON.parse(body);
    alter(response.data.node);
    return parseListing(id, response);
  };
  const user = (n: number, name?: string) => ({ __typename: 'ContextualUser', id: btoa(`ContextualUser:${n}`), displayFirstName: name });

  it('reads the primary host, named by the host card, and the other co-hosts in order', () => {
    const { host, cohosts } = altered((node) => {
      node['contextualPrimaryHost'] = user(1);
      node['cohosts'] = [user(3, 'Ana'), user(2), user(3, 'Ana'), user(1, 'Primary')];
    });
    expect(baseline.host.name).toMatch(/\S/);
    expect(host).toEqual({ ...baseline.host, id: '1' });
    expect(cohosts).toEqual([{ id: '3', name: 'Ana' }, { id: '2', name: null }]);
  });

  it('returns no account id when the response names several accounts', () => {
    const { host } = altered((node) => void (node['other'] = { userId: btoa('DemandUser:1') }));
    expect(host).toEqual({ id: baseline.host.id, accountId: null, name: null, about: null, timeAsHost: null });
  });

  it('returns no co-hosts for a listing without any', () => {
    expect(altered((node) => void (node['cohosts'] = [])).cohosts).toEqual([]);
  });

  it('rejects a response whose primary host, co-host list or co-host id is missing', () => {
    expect(() => altered((node) => delete node['contextualPrimaryHost'])).toThrow(ShapeError);
    expect(() => altered((node) => delete node['cohosts'])).toThrow(ShapeError);
    expect(() => altered((node) => void (node['cohosts'] = [{ displayFirstName: 'Ana' }]))).toThrow(ShapeError);
  });

  it('reads the real capacity of a home shown as 16+ guests, and rejects any other disagreement', () => {
    /** The recorded listing with one capacity on its node and another everywhere else. */
    const withCapacities = (real: number, displayed: number) => {
      const response = JSON.parse(body.replace(/"personCapacity":\d+/g, `"personCapacity":${displayed}`));
      response.data.node.personCapacity = real;
      return () => parseListing(id, response).guestCapacity;
    };
    expect(withCapacities(22, 16)()).toBe(22);
    expect(withCapacities(16, 16)()).toBe(16);
    expect(withCapacities(4, 16)).toThrow(ShapeError);
    expect(withCapacities(22, 4)).toThrow(ShapeError);
  });

  it('rejects a response without a guest capacity or a coordinate', () => {
    expect(() => parse(body.replaceAll('"personCapacity"', '"maxGuests"'))).toThrow(ShapeError);
    expect(() => parse(body.replaceAll('"isExactLocation"', '"locationPrecision"'))).toThrow(ShapeError);
  });

  it('treats a response with no listing data as something other than a listing', () => {
    expect(() => parseListing(id, { data: { presentation: null } })).toThrow(MarkerMissingError);
  });
});
