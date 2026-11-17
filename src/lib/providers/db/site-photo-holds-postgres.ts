import { z } from "zod";
import { DbError } from "./errors";
import type { PgHelpers } from "./photos-postgres";
import { compareHoldRows, isHoldMediaId, SITE_PHOTO_HOLD_OUTCOMES, SITE_PHOTO_HOLDS_TABLE, validHold, validRelease } from "./site-photo-holds";
import type { SitePhotoHoldOutcome, SitePhotoHoldRow, SitePhotoHoldsTable } from "./types";

/** `Db.sitePhotoHolds` over 0067's table (issue #257). */

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const COLS = "id, media_id, request_id, held_at, held_by, released_at, released_by, outcome, tenants!inner(slug)";

const Raw = z.object({
  id: z.string(),
  media_id: z.string(),
  request_id: z.string().nullable(),
  held_at: Timestamp,
  held_by: z.string(),
  released_at: Timestamp.nullable(),
  released_by: z.string().nullable(),
  outcome: z.enum(SITE_PHOTO_HOLD_OUTCOMES as [SitePhotoHoldOutcome, ...SitePhotoHoldOutcome[]]).nullable(),
  tenants: z.object({ slug: z.string() }),
});

const IdRow = z.object({ id: z.string() });

function toRow(raw: z.infer<typeof Raw>): SitePhotoHoldRow {
  return {
    id: raw.id,
    slug: raw.tenants.slug,
    mediaId: raw.media_id,
    requestId: raw.request_id,
    heldAt: new Date(raw.held_at).toISOString(),
    heldBy: raw.held_by,
    releasedAt: raw.released_at === null ? null : new Date(raw.released_at).toISOString(),
    releasedBy: raw.released_by,
    outcome: raw.outcome,
  };
}

export function postgresSitePhotoHolds(h: PgHelpers): SitePhotoHoldsTable {
  const { client, run, rows, pageAll, tenantIdFor } = h;

  /** The tenant id, or null for an unknown slug (a read finds nothing). */
  async function tenantOrNull(op: string, slug: string): Promise<string | null> {
    try {
      return await tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return null;
      throw error;
    }
  }

  return {
    hold: (slug, input) =>
      run("sitePhotoHolds.hold", async () => {
        const op = "sitePhotoHolds.hold";
        const v = validHold(op, input);
        const tenantId = await tenantIdFor(op, slug);
        const written = await rows(
          op,
          Raw,
          client
            .from(SITE_PHOTO_HOLDS_TABLE)
            .insert({ tenant_id: tenantId, media_id: v.mediaId, request_id: v.requestId, held_at: v.at.toISOString(), held_by: v.heldBy })
            .select(COLS),
        );
        const row = written[0];
        if (!row) throw new DbError("malformed_response", op, {}, "Insert returned no row.");
        return toRow(row);
      }),

    release: (slug, mediaId, input) =>
      run("sitePhotoHolds.release", async () => {
        const op = "sitePhotoHolds.release";
        const v = validRelease(op, input);
        if (!isHoldMediaId(mediaId)) return null;
        const tenantId = await tenantOrNull(op, slug);
        if (tenantId === null) return null;
        const released = await rows(
          op,
          Raw,
          client
            .from(SITE_PHOTO_HOLDS_TABLE)
            .update({ released_at: v.at.toISOString(), released_by: v.releasedBy, outcome: v.outcome })
            .eq("tenant_id", tenantId)
            .eq("media_id", mediaId)
            .is("released_at", null)
            .select(COLS),
        );
        return released[0] ? toRow(released[0]) : null;
      }),

    openForTenant: (slug) =>
      run("sitePhotoHolds.openForTenant", async () => {
        const op = "sitePhotoHolds.openForTenant";
        const tenantId = await tenantOrNull(op, slug);
        if (tenantId === null) return [];
        const open = await rows(op, Raw, client.from(SITE_PHOTO_HOLDS_TABLE).select(COLS).eq("tenant_id", tenantId).is("released_at", null));
        return open.map(toRow).sort(compareHoldRows);
      }),

    automaticSince: (slug, since) =>
      run("sitePhotoHolds.automaticSince", async () => {
        const op = "sitePhotoHolds.automaticSince";
        const tenantId = await tenantOrNull(op, slug);
        if (tenantId === null) return 0;
        const found = await rows(
          op,
          IdRow,
          client.from(SITE_PHOTO_HOLDS_TABLE).select("id").eq("tenant_id", tenantId).not("request_id", "is", null).gte("held_at", since.toISOString()),
        );
        return found.length;
      }),

    listForOps: () =>
      run("sitePhotoHolds.listForOps", async () => {
        const op = "sitePhotoHolds.listForOps";
        const raws = await pageAll(op, Raw, (from, to) =>
          client.from(SITE_PHOTO_HOLDS_TABLE).select(COLS).order("held_at", { ascending: true }).order("id", { ascending: true }).range(from, to),
        );
        return raws.map(toRow).sort(compareHoldRows);
      }),
  };
}
