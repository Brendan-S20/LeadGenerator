import { randomUUID } from "node:crypto";
import { DbError } from "./errors";
import { OWNER_GALLERY_MAX_PAIRS, sameIdSet, validGalleryAct, validGalleryCaption, validGalleryPair } from "./owner-gallery";
import type { OwnerGalleryPairRow, OwnerGalleryTable } from "./types";

export interface FakeOwnerGalleryContext {
  tenantOrThrow(op: string, slug: string): { readonly id: string };
  tenantBySlug(slug: string): { readonly id: string } | undefined;
  slugOf(tenantId: string): string;
}

interface PairRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly beforeMediaId: string;
  readonly afterMediaId: string;
  caption: string;
  position: number;
  setBy: string;
  readonly createdAt: number;
  updatedAt: number;
  /** Insertion order, the tie break 0041's index uses (created_at, then id). */
  readonly seq: number;
}

/**
 * `Db.ownerGallery` over one in-memory map, with 0041's rules: a photo in one
 * pair at most per tenant, at most `OWNER_GALLERY_MAX_PAIRS` pairs, and order
 * by position, then creation.
 */
export function fakeOwnerGallery(ctx: FakeOwnerGalleryContext): { ownerGallery: OwnerGalleryTable; count(): number } {
  const rows = new Map<string, PairRecord>();
  let seq = 0;

  const toRow = (r: PairRecord): OwnerGalleryPairRow => ({
    id: r.id,
    slug: ctx.slugOf(r.tenantId),
    beforeMediaId: r.beforeMediaId,
    afterMediaId: r.afterMediaId,
    caption: r.caption,
    position: r.position,
    setBy: r.setBy,
    createdAt: new Date(r.createdAt).toISOString(),
    updatedAt: new Date(r.updatedAt).toISOString(),
  });

  const ofTenant = (tenantId: string): PairRecord[] =>
    [...rows.values()].filter((r) => r.tenantId === tenantId).sort((a, b) => a.position - b.position || a.seq - b.seq);

  const mine = (slug: string, id: string): PairRecord | undefined => {
    const tenant = ctx.tenantBySlug(slug);
    const r = rows.get(id);
    return tenant && r && r.tenantId === tenant.id ? r : undefined;
  };

  return {
    count: () => rows.size,
    ownerGallery: {
      async list(slug) {
        const tenant = ctx.tenantBySlug(slug);
        return tenant ? ofTenant(tenant.id).map(toRow) : [];
      },

      async add(slug, input) {
        const op = "ownerGallery.add";
        const pair = validGalleryPair(op, input);
        const tenant = ctx.tenantOrThrow(op, slug);
        const current = ofTenant(tenant.id);
        if (current.length >= OWNER_GALLERY_MAX_PAIRS) throw new DbError("conflict", op, {}, "The gallery is at its pair cap.");
        const used = new Set(current.flatMap((r) => [r.beforeMediaId, r.afterMediaId]));
        if (used.has(pair.beforeMediaId) || used.has(pair.afterMediaId)) throw new DbError("conflict", op, {}, "A photo is already in a pair.");
        const at = pair.at.getTime();
        const record: PairRecord = {
          id: randomUUID(),
          tenantId: tenant.id,
          beforeMediaId: pair.beforeMediaId,
          afterMediaId: pair.afterMediaId,
          caption: pair.caption,
          position: current.length === 0 ? 0 : Math.max(...current.map((r) => r.position)) + 1,
          setBy: pair.setBy,
          createdAt: at,
          updatedAt: at,
          seq: seq++,
        };
        rows.set(record.id, record);
        return toRow(record);
      },

      async setCaption(slug, id, caption, act) {
        const op = "ownerGallery.setCaption";
        const text = validGalleryCaption(op, caption);
        const who = validGalleryAct(op, act);
        const r = mine(slug, id);
        if (!r) return null;
        r.caption = text;
        r.setBy = who.setBy;
        r.updatedAt = who.at.getTime();
        return toRow(r);
      },

      async setOrder(slug, ids, act) {
        const op = "ownerGallery.setOrder";
        const who = validGalleryAct(op, act);
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return false;
        const current = ofTenant(tenant.id);
        if (!sameIdSet(current.map((r) => r.id), ids)) return false;
        ids.forEach((id, position) => {
          const r = rows.get(id)!;
          if (r.position === position) return;
          r.position = position;
          r.setBy = who.setBy;
          r.updatedAt = who.at.getTime();
        });
        return true;
      },

      async remove(slug, id) {
        const r = mine(slug, id);
        return r ? rows.delete(r.id) : false;
      },

      async listForOps() {
        return [...rows.values()]
          .sort((a, b) => {
            const sa = ctx.slugOf(a.tenantId);
            const sb = ctx.slugOf(b.tenantId);
            return sa < sb ? -1 : sa > sb ? 1 : a.position - b.position || a.seq - b.seq;
          })
          .map(toRow);
      },
    },
  };
}
