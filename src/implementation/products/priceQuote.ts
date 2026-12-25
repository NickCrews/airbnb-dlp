import { graphql, nodeId } from '../airbnb.ts';
import type { Call } from '../call.ts';
import { AirbnbError } from '../../errors.ts';
import { ShapeError } from '../parse-errors.ts';
import { asRecord, asString, isRecord } from '../json.ts';
import { parsePrice } from './price.ts';
import type { Price, Stay } from '../../types.ts';

export function priceQuoteVariables(stay: Stay): Record<string, unknown> {
  const dates = { startDate: stay.checkIn, endDate: stay.checkOut };
  const g = stay.guests;
  return {
    id: nodeId('DemandStayListing', stay.id),
    dateRange: dates,
    guestCounts: g
      ? {
          numberOfAdults: g.adults ?? 1,
          numberOfChildren: g.children ?? 0,
          numberOfInfants: g.infants ?? 0,
          numberOfPets: g.pets ?? 0,
        }
      : null,
    // The query rejects a request that leaves out any of these.
    includePdpMigrationBookItCalendarSheetFragment: false,
    includePdpMigrationBookItFloatingFooterFragment: false,
    includePdpMigrationBookItNavFragment: false,
    includePdpMigrationBookItSidebarFragment: true,
    includeGalleryBookItCtaFragment: false,
    includeOverviewMerchandisingTipsFragment: false,
    includeStaysPdpPriceHeatmapFragment: false,
    priceHeatmapDateRange: dates,
    p3ImpressionId: null,
    selectedCancellationPolicyId: null,
    causeId: null,
    selectedGuestOptionId: null,
    federatedSearchId: null,
    interactionType: null,
    logEntityPricingViewEvent: false,
  };
}

export function parsePriceQuote(json: unknown, currency: string): Price {
  const bookIt = asRecord(asRecord(asRecord(json)['data'])['node'])['pdpPresentation'];
  const section = asRecord(bookIt)['bookIt'];
  if (!isRecord(section)) throw new ShapeError('price quote response has no pdpPresentation.bookIt');
  const price = section['structuredDisplayPrice'];
  if (!isRecord(price)) {
    const reason = asString(asRecord(section['availability'])['unavailabilityMessage']);
    throw new AirbnbError('StayUnavailable', reason ?? 'Airbnb gave no price for this stay');
  }
  const parsed = parsePrice(price, currency);
  if (parsed === null) throw new ShapeError('price has no single nights or monthly line, or its lines do not add up to the displayed amount');
  return parsed;
}

export async function fetchPriceQuote(call: Call, stay: Stay): Promise<Price> {
  const { json, result } = await graphql(call, 'StaysPdpBookItQuery', priceQuoteVariables(stay));
  try {
    return parsePriceQuote(json, call.ctx.currency);
  } catch (cause) {
    if (cause instanceof AirbnbError) {
      throw new AirbnbError(cause.category, cause.message, { exchange: result.exchange });
    }
    throw call.parseError(cause, result.exchange);
  }
}
