import type { ServedSampleSlug } from "@/lib/pipeline/fixture-samples";
import { checkOfferBanner } from "@/lib/pipeline/offer-banner";
import type { PackId } from "@/lib/industry/packs";
import type { BusinessFacts } from "@/lib/schemas/site";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { dayIn, offerShowsOn } from "@/app/_lib/site-offers/store";
import type { OfferCoupon } from "@/app/_lib/site-offers/coupon";

/**
 * Issue #196: the made-up offer on the one demo whose theme carries the
 * hero coupon (halvernook-heating-cooling, direction C). On a real tenant
 * the coupon renders only from the owner's own `site_offers` row, at serve
 * time (`withOfferBanner`); a sample has no owner and no row, so this is the
 * entry that stands in for the row, and nothing else on a sample draws a
 * coupon. It goes through the same gates the owner's row goes through: the
 * date window in the business's own zone, and `checkOfferBanner` against
 * the sample's facts, so a made-up offer may not promise what the record
 * does not hold (INV-9, SG3). The coupon's tag says it is made up.
 *
 * The window is fixed, like an owner's: the day after `endsOn` the sample
 * builds with no coupon, the hero holds its layout, and the entry is updated
 * by hand or left down. Nothing here is inferred from the clock.
 */
export interface SampleOffer extends OfferCoupon {
  /** YYYY-MM-DD, the first day. */
  readonly startsOn: string;
}

export const SAMPLE_OFFERS: Readonly<Partial<Record<ServedSampleSlug, SampleOffer>>> = {
  "halvernook-heating-cooling": {
    offerText: "Fall furnace or boiler tune-up",
    price: "from $189",
    terms: "Cleaning, new nozzle and filter, and a safety check. One per household, booked by the end date.",
    startsOn: "2026-11-01",
    endsOn: "2027-01-31",
  },
};

/**
 * The sample's offer as it stands at `now`, or null: no entry, outside its
 * window in the business's own zone, or refused by the claims check.
 */
export function sampleOfferFor(slug: string, facts: BusinessFacts, packId: PackId | undefined, now: Date): SampleOffer | null {
  const offer = Object.prototype.hasOwnProperty.call(SAMPLE_OFFERS, slug) ? SAMPLE_OFFERS[slug as ServedSampleSlug] : undefined;
  if (!offer) return null;
  if (!offerShowsOn(offer, dayIn(ownerTimeZone(facts.region), now))) return null;
  if (!checkOfferBanner({ offerText: offer.offerText, terms: offer.terms, price: offer.price }, facts, packId, now).ok) return null;
  return offer;
}
