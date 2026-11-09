import { z } from "zod";
import { DbError } from "./errors";
import type { PgHelpers } from "./photos-postgres";
import { isGalleryId, OWNER_GALLERY_MAX_PAIRS, OWNER_GALLERY_TABLE, sameIdSet, validGalleryAct, validGalleryCaption, validGalleryPair } from "./owner-gallery";
import type { OwnerGalleryPairRow, OwnerGalleryTable } from "./types";

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");

const PAIR_COLS = "id, before_media_id, after_media_id, caption, position, set_by, created_at, updated_at, tenants!inner(slug)";

const PairRaw = z.object({
  id: z.string(),
  before_media_id: z.string(),
  after_media_id: z.string(),
  caption: z.string(),
  position: z.number().int(),
  set_by: z.string(),
  created_at: Timestamp,
  updated_at: Timestamp,
  tenants: z.object({ slug: z.string() }),
});

const IdRow = z.object({ id: z.string() });

function toRow(raw: z.infer<typeof PairRaw>): OwnerGalleryPairRow {
  return {
    id: raw.id,
    slug: raw.tenants.slug,
    beforeMediaId: raw.before_media_id,
    afterMediaId: raw.after_media_id,
    caption: raw.caption,
    position: raw.position,
    setBy: raw.set_by,
    createdAt: new Date(raw.created_at).toISOString(),
    updatedAt: new Date(raw.updated_at).toISOString(),
  };
}

/**
 * `Db.ownerGallery` over 0041. Every call is keyed by the tenant's id,
 * resolved from the slug; the database holds the rules again (one pair per
 * photo per tenant, the media row is this tenant's owner upload, the cap), so
 * a race between two saves cannot break them.
 */
export function postgresOwnerGallery(h: PgHelpers): OwnerGalleryTable {
  const { client, run, rows, one, pageAll, tenantIdFor } = h;

  async function tenantIdOrNull(op: string, slug: string): Promise<string | null> {
    try {
      return await tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return null;
      throw error;
    }
  }

  const listFor = (op: string, tenantId: string) =>
    rows(
      op,
      PairRaw,
      client
        .from(OWNER_GALLERY_TABLE)
        .select(PAIR_COLS)
        .eq("tenant_id", tenantId)
        .order("position", { ascending: true })
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
    );

  return {
    list: (slug) =>
      run("ownerGallery.list", async () => {
        const op = "ownerGallery.list";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return [];
        return (await listFor(op, tenantId)).map(toRow);
      }),

    add: (slug, input) =>
      run("ownerGallery.add", async () => {
        const op = "ownerGallery.add";
        const pair = validGalleryPair(op, input);
        const tenantId = await tenantIdFor(op, slug);
        const current = await listFor(op, tenantId);
        if (current.length >= OWNER_GALLERY_MAX_PAIRS) throw new DbError("conflict", op, {}, "The gallery is at its pair cap.");
        const used = new Set(current.flatMap((r) => [r.before_media_id, r.after_media_id]));
        if (used.has(pair.beforeMediaId) || used.has(pair.afterMediaId)) throw new DbError("conflict", op, {}, "A photo is already in a pair.");
        const position = current.length === 0 ? 0 : Math.max(...current.map((r) => r.position)) + 1;
        const at = pair.at.toISOString();
        const written = await rows(
          op,
          PairRaw,
          client
            .from(OWNER_GALLERY_TABLE)
            .insert({
              tenant_id: tenantId,
              before_media_id: pair.beforeMediaId,
              after_media_id: pair.afterMediaId,
              caption: pair.caption,
              position,
              set_by: pair.setBy,
              created_at: at,
              updated_at: at,
            })
            .select(PAIR_COLS),
        );
        const row = written[0];
        if (!row) throw new DbError("malformed_response", op, {}, "Insert returned no row.");
        return toRow(row);
      }),

    setCaption: (slug, id, caption, act) =>
      run("ownerGallery.setCaption", async () => {
        const op = "ownerGallery.setCaption";
        const text = validGalleryCaption(op, caption);
        const who = validGalleryAct(op, act);
        if (!isGalleryId(id)) return null;
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return null;
        const raw = await one(
          op,
          PairRaw,
          client
            .from(OWNER_GALLERY_TABLE)
            .update({ caption: text, set_by: who.setBy, updated_at: who.at.toISOString() })
            .eq("tenant_id", tenantId)
            .eq("id", id)
            .select(PAIR_COLS)
            .maybeSingle(),
        );
        return raw ? toRow(raw) : null;
      }),

    setOrder: (slug, ids, act) =>
      run("ownerGallery.setOrder", async () => {
        const op = "ownerGallery.setOrder";
        const who = validGalleryAct(op, act);
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        const current = await listFor(op, tenantId);
        if (!sameIdSet(current.map((r) => r.id), ids)) return false;
        // Position is not unique (0041), so each row moves on its own and a
        // second save that interleaves leaves a valid, if mixed, order.
        for (const [position, id] of ids.entries()) {
          if (current.find((r) => r.id === id)?.position === position) continue;
          await rows(
            op,
            IdRow,
            client
              .from(OWNER_GALLERY_TABLE)
              .update({ position, set_by: who.setBy, updated_at: who.at.toISOString() })
              .eq("tenant_id", tenantId)
              .eq("id", id)
              .select("id"),
          );
        }
        return true;
      }),

    remove: (slug, id) =>
      run("ownerGallery.remove", async () => {
        const op = "ownerGallery.remove";
        if (!isGalleryId(id)) return false;
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        const gone = await rows(op, IdRow, client.from(OWNER_GALLERY_TABLE).delete().eq("tenant_id", tenantId).eq("id", id).select("id"));
        return gone.length === 1;
      }),

    listForOps: () =>
      run("ownerGallery.listForOps", async () => {
        const op = "ownerGallery.listForOps";
        const raws = await pageAll(op, PairRaw, (from, to) =>
          client
            .from(OWNER_GALLERY_TABLE)
            .select(PAIR_COLS)
            .order("tenant_id", { ascending: true })
            .order("position", { ascending: true })
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
        );
        // By slug, then the owner's order: a stable sort over the page order.
        return raws.map(toRow).sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
      }),
  };
}
