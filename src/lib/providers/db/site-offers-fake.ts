import { validSiteOffer } from "./site-offers";
import type { SiteOfferRow, SiteOffersTable, TenantRow } from "./types";

export interface FakeSiteOffersContext {
  tenantOrThrow(op: string, slug: string): TenantRow;
  tenantBySlug(slug: string): TenantRow | undefined;
  slugOf(tenantId: string): string;
}

interface OfferRecord {
  readonly offerText: string;
  readonly price: string | null;
  readonly terms: string | null;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly setBy: string;
  readonly updatedAt: number;
}

/** `Db.siteOffers` over one in-memory map keyed by tenant id, like 0037's primary key. */
export function fakeSiteOffers(ctx: FakeSiteOffersContext): { siteOffers: SiteOffersTable; count(): number } {
  const rows = new Map<string, OfferRecord>();

  function toRow(tenantId: string, r: OfferRecord): SiteOfferRow {
    return {
      slug: ctx.slugOf(tenantId),
      offerText: r.offerText,
      price: r.price,
      terms: r.terms,
      startsOn: r.startsOn,
      endsOn: r.endsOn,
      setBy: r.setBy,
      updatedAt: new Date(r.updatedAt).toISOString(),
    };
  }

  return {
    count: () => rows.size,
    siteOffers: {
      async get(slug) {
        const tenant = ctx.tenantBySlug(slug);
        const r = tenant ? rows.get(tenant.id) : undefined;
        return tenant && r ? toRow(tenant.id, r) : null;
      },

      async put(slug, input) {
        const op = "siteOffers.put";
        const offer = validSiteOffer(op, input);
        const tenant = ctx.tenantOrThrow(op, slug);
        const record: OfferRecord = {
          offerText: offer.offerText,
          price: offer.price ?? null,
          terms: offer.terms,
          startsOn: offer.startsOn,
          endsOn: offer.endsOn,
          setBy: offer.setBy,
          updatedAt: offer.at.getTime(),
        };
        rows.set(tenant.id, record);
        return toRow(tenant.id, record);
      },

      async remove(slug, onlyIfUpdatedAt) {
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return false;
        const r = rows.get(tenant.id);
        if (r && onlyIfUpdatedAt !== undefined && new Date(r.updatedAt).toISOString() !== onlyIfUpdatedAt) return false;
        return rows.delete(tenant.id);
      },

      async listForOps() {
        return [...rows.entries()]
          .map(([tenantId, r]) => toRow(tenantId, r))
          .sort((a, b) => (a.endsOn < b.endsOn ? -1 : a.endsOn > b.endsOn ? 1 : a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
      },
    },
  };
}
