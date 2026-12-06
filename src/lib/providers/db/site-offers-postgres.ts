import { z } from "zod";
import { DbError } from "./errors";
import type { PgHelpers } from "./photos-postgres";
import { SITE_OFFERS_TABLE, validSiteOffer } from "./site-offers";
import type { SiteOfferRow, SiteOffersTable } from "./types";

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const SITE_OFFER_COLS = "offer_text, price, terms, starts_on, ends_on, set_by, updated_at, tenants!inner(slug)";

const SiteOfferRaw = z.object({
  offer_text: z.string(),
  /* Issue #196, 0064. Until 0064 is applied the select fails on the column and the serve path shows no offer (a failed read never fails a page). */
  price: z.string().nullable(),
  terms: z.string().nullable(),
  starts_on: Day,
  ends_on: Day,
  set_by: z.string(),
  updated_at: Timestamp,
  tenants: z.object({ slug: z.string() }),
});

const TenantIdRow = z.object({ tenant_id: z.string() });

function toRow(raw: z.infer<typeof SiteOfferRaw>): SiteOfferRow {
  return {
    slug: raw.tenants.slug,
    offerText: raw.offer_text,
    price: raw.price,
    terms: raw.terms,
    startsOn: raw.starts_on,
    endsOn: raw.ends_on,
    setBy: raw.set_by,
    updatedAt: new Date(raw.updated_at).toISOString(),
  };
}

export function postgresSiteOffers(h: PgHelpers): SiteOffersTable {
  const { client, run, rows, one, pageAll, tenantIdFor } = h;

  async function tenantIdOrNull(op: string, slug: string): Promise<string | null> {
    try {
      return await tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return null;
      throw error;
    }
  }

  return {
    get: (slug) =>
      run("siteOffers.get", async () => {
        const op = "siteOffers.get";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return null;
        const raw = await one(op, SiteOfferRaw, client.from(SITE_OFFERS_TABLE).select(SITE_OFFER_COLS).eq("tenant_id", tenantId).maybeSingle());
        return raw ? toRow(raw) : null;
      }),

    put: (slug, input) =>
      run("siteOffers.put", async () => {
        const op = "siteOffers.put";
        const offer = validSiteOffer(op, input);
        const tenantId = await tenantIdFor(op, slug);
        const written = await rows(
          op,
          SiteOfferRaw,
          client
            .from(SITE_OFFERS_TABLE)
            .upsert(
              {
                tenant_id: tenantId,
                offer_text: offer.offerText,
                price: offer.price ?? null,
                terms: offer.terms,
                starts_on: offer.startsOn,
                ends_on: offer.endsOn,
                set_by: offer.setBy,
                updated_at: offer.at.toISOString(),
              },
              { onConflict: "tenant_id" },
            )
            .select(SITE_OFFER_COLS),
        );
        const row = written[0];
        if (!row) throw new DbError("malformed_response", op, {}, "Upsert returned no row.");
        return toRow(row);
      }),

    remove: (slug, onlyIfUpdatedAt) =>
      run("siteOffers.remove", async () => {
        const op = "siteOffers.remove";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        let del = client.from(SITE_OFFERS_TABLE).delete().eq("tenant_id", tenantId);
        // updated_at is written from a millisecond ISO string (put), so the exact save compares equal.
        if (onlyIfUpdatedAt !== undefined) del = del.eq("updated_at", onlyIfUpdatedAt);
        const gone = await rows(op, TenantIdRow, del.select("tenant_id"));
        return gone.length === 1;
      }),

    listForOps: () =>
      run("siteOffers.listForOps", async () => {
        const op = "siteOffers.listForOps";
        const raws = await pageAll(op, SiteOfferRaw, (from, to) =>
          client
            .from(SITE_OFFERS_TABLE)
            .select(SITE_OFFER_COLS)
            .order("ends_on", { ascending: true })
            .order("tenant_id", { ascending: true })
            .range(from, to),
        );
        return raws.map(toRow);
      }),
  };
}
