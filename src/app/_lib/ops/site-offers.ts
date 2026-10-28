import { activeOfferFor, type OfferServeDeps, defaultOfferServeDeps } from "@/app/_lib/site-offers/banner";
import { dayIn, offerStatus, type OfferStatus } from "@/app/_lib/site-offers/store";
import { ownerTimeZone } from "@/lib/geo/us-states";
import type { SiteOfferRow } from "@/lib/providers/db";

/**
 * Issue #67: the operator's view of owner offer banners. Every stored offer,
 * soonest end first, with whether it is on the site right now: its dates in
 * the business's own zone, and the same plan and claims checks the serve path
 * runs, so "showing" here means a visitor sees it. Read only.
 */

export interface OpsOfferRow {
  readonly offer: SiteOfferRow;
  readonly status: OfferStatus;
  /** True only when the serve path would add the banner to a page right now. */
  readonly live: boolean;
}

export async function listOpsOffers(now: Date = new Date(), deps: OfferServeDeps = defaultOfferServeDeps): Promise<OpsOfferRow[]> {
  const offers = await deps.store().listForOps();
  return Promise.all(
    offers.map(async (offer) => {
      const record = await deps.record(offer.slug).catch(() => null);
      const today = dayIn(ownerTimeZone(record?.facts.region), now);
      const live = (await activeOfferFor(offer.slug, now, deps)) !== null;
      return { offer, status: offerStatus(offer, today), live };
    }),
  );
}
