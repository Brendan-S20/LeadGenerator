import type { SiteOfferRow, SiteOffersTable } from "@/lib/providers/db";
import { validSiteOffer } from "@/lib/providers/db/site-offers";

/**
 * The files backend's offer store: one in-process map keyed by slug, as the
 * change requests' memory store. A local server forgets offers on restart.
 */

let rows = new Map<string, SiteOfferRow>();
let installed: SiteOffersTable | null = null;

const table: SiteOffersTable = {
  async get(slug) {
    return rows.get(slug) ?? null;
  },

  async put(slug, input) {
    const offer = validSiteOffer("siteOffers.put", input);
    const row: SiteOfferRow = {
      slug,
      offerText: offer.offerText,
      price: offer.price ?? null,
      terms: offer.terms,
      startsOn: offer.startsOn,
      endsOn: offer.endsOn,
      setBy: offer.setBy,
      updatedAt: offer.at.toISOString(),
    };
    rows.set(slug, row);
    return row;
  },

  async remove(slug, onlyIfUpdatedAt) {
    const r = rows.get(slug);
    if (r && onlyIfUpdatedAt !== undefined && r.updatedAt !== onlyIfUpdatedAt) return false;
    return rows.delete(slug);
  },

  async listForOps() {
    return [...rows.values()].sort((a, b) => (a.endsOn < b.endsOn ? -1 : a.endsOn > b.endsOn ? 1 : a.slug < b.slug ? -1 : 1));
  },
};

export function memorySiteOffers(): SiteOffersTable {
  return installed ?? table;
}

export function installMemorySiteOffersForTests(store: SiteOffersTable | null): void {
  installed = store;
  rows = new Map();
}
