import { randomUUID } from "node:crypto";
import type { SitePhotoHoldsTable, TakedownRequestRow, TakedownRequestsTable } from "@/lib/providers/db";
import { inMemorySitePhotoHolds } from "@/lib/providers/db/site-photo-holds";
import { compareTakedownRows, validTakedownRequest, validTakedownResolve } from "@/lib/providers/db/takedown-requests";

/**
 * The files backend's take-down request store: one in-process list, as the
 * offer banner's memory store. A local server forgets requests on restart.
 */

let rows: TakedownRequestRow[] = [];
let installed: TakedownRequestsTable | null = null;

const table: TakedownRequestsTable = {
  async insert(slug, input) {
    const v = validTakedownRequest("takedownRequests.insert", input);
    const row: TakedownRequestRow = {
      id: randomUUID(),
      slug,
      requesterName: v.requesterName,
      requesterEmail: v.requesterEmail,
      relationship: v.relationship,
      message: v.message,
      receivedAt: v.at.toISOString(),
      resolvedAt: null,
      resolvedBy: null,
      resolution: null,
      scope: v.scope ?? "site",
      target: v.target ?? null,
      mediaId: v.mediaId ?? null,
    };
    rows.push(row);
    return row;
  },

  async resolveOpenForTenant(slug, input) {
    const v = validTakedownResolve("takedownRequests.resolveOpenForTenant", input);
    let n = 0;
    rows = rows.map((r) => {
      if (r.slug !== slug || r.resolvedAt !== null) return r;
      n += 1;
      return { ...r, resolvedAt: v.at.toISOString(), resolvedBy: v.resolvedBy, resolution: v.resolution };
    });
    return n;
  },

  async openCountForTenant(slug) {
    return rows.filter((r) => r.slug === slug && r.scope === "site" && r.resolvedAt === null).length;
  },

  async resolveOne(slug, id, input) {
    const v = validTakedownResolve("takedownRequests.resolveOne", input);
    let hit = false;
    rows = rows.map((r) => {
      if (r.id !== id || r.slug !== slug || r.resolvedAt !== null) return r;
      hit = true;
      return { ...r, resolvedAt: v.at.toISOString(), resolvedBy: v.resolvedBy, resolution: v.resolution };
    });
    return hit;
  },

  async listForOps() {
    return [...rows].sort(compareTakedownRows);
  },
};

export function memoryTakedownRequests(): TakedownRequestsTable {
  return installed ?? table;
}

export function installMemoryTakedownRequestsForTests(store: TakedownRequestsTable | null): void {
  installed = store;
  rows = [];
  holds.clear();
  installedHolds = null;
}

// ------------------------------------------------------------ photo holds (issue #257)

/**
 * The files backend's photo holds, in process like the requests above. A
 * local server forgets them on restart; a hold is seeded by sending a photo
 * request through /takedown/<slug> or by "Hold this photo" in /ops/media.
 */
const holds = inMemorySitePhotoHolds();
let installedHolds: SitePhotoHoldsTable | null = null;

export function memorySitePhotoHolds(): SitePhotoHoldsTable {
  return installedHolds ?? holds.table;
}

export function installMemorySitePhotoHoldsForTests(store: SitePhotoHoldsTable | null): void {
  installedHolds = store;
  holds.clear();
}
