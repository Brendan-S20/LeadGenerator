import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { ownerVariantPath } from "@/lib/providers/storage/paths";
import type { OwnerBytesStore, OwnerThumbnailReader, StockVariantObject } from "@/lib/providers/storage/types";
import type { PhotoTables } from "./tables";

/**
 * The operator's thumbnail of one owner photo, for `/ops/uploads`. ADR-0019
 * decision 6 (the operator sees photos read only before approving); INV-28
 * (the route that serves it checks the operator session first and writes
 * nothing); the INV-14 ruling ("keep copies" covers the operator's review
 * view, internal handling never shown outside The North).
 *
 * Tenant scoped like every store read: the row is looked up as the slug's
 * (`ownerMedia.getById(slug, id)`), and bytes are read under that row's own
 * tenant id, which the owner store fences again. Never a bucket URL, never a
 * redirect: bytes in the response body, or the 404.
 *
 *   approved  the 640 WebP variant approval made, through `read`.
 *   pending   a downscale of the stored master. The owner store's `read`
 *             takes variant paths only, on purpose, and a pending photo has
 *             no variants (they are made at approval, decision 7). Making
 *             them here would be a write from the back house, which INV-28
 *             clause 5 forbids. So the store needs one more read-only
 *             capability, `OwnerThumbnailReader` (`readThumbnail`, now on
 *             the provider's store): decode the master, downscale in memory
 *             to at most 320 px wide, return WebP, store nothing. A store
 *             without it (a test double) still gives the 404.
 *   rejected, withdrawn  the 404; their bytes are gone.
 */

/**
 * The read-only master downscale, JOIN POINT landed (sprint 2026-09-25-s):
 * declared here first, now `readThumbnail` on the storage provider's
 * `OwnerBytesStore` (live and fake), re-exported under the same name.
 */
export type { OwnerThumbnailReader } from "@/lib/providers/storage/types";

export const THUMBNAIL_WIDTH = 320;

export interface ThumbnailDeps {
  readonly tables: Pick<PhotoTables, "ownerMedia">;
  readonly bytes: Pick<OwnerBytesStore, "read"> & Partial<OwnerThumbnailReader>;
}

export type ThumbnailOutcome =
  | { readonly kind: "ok"; readonly object: StockVariantObject }
  | { readonly kind: "not_found" }
  | { readonly kind: "unavailable" };

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function isWebp(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
}

/** True when the pending-photo thumbnail can be made in this process. */
export function canThumbnailPending(bytes: ThumbnailDeps["bytes"]): boolean {
  return typeof bytes.readThumbnail === "function";
}

export async function resolveThumbnail(slug: unknown, mediaId: unknown, deps: ThumbnailDeps): Promise<ThumbnailOutcome> {
  if (typeof slug !== "string" || !SLUG.test(slug) || typeof mediaId !== "string" || !LOWER_UUID.test(mediaId)) return { kind: "not_found" };
  const row = await deps.tables.ownerMedia.getById(slug, mediaId);
  if (!row || row.slug !== slug || row.license !== "owner_upload") return { kind: "not_found" };

  let object: StockVariantObject | null;
  try {
    if (row.reviewStatus === "approved") {
      const path = ownerVariantPath(row.storagePath, 640, "webp");
      if (!path) return { kind: "not_found" };
      object = await deps.bytes.read({ tenantId: row.tenantId, path });
    } else if (row.reviewStatus === "pending" && typeof deps.bytes.readThumbnail === "function") {
      object = await deps.bytes.readThumbnail({ tenantId: row.tenantId, mediaId: row.id });
    } else {
      return { kind: "not_found" };
    }
  } catch {
    return { kind: "unavailable" };
  }
  if (!object || object.contentType !== "image/webp" || !isWebp(object.bytes)) return { kind: "not_found" };
  return { kind: "ok", object };
}

// ------------------------------------------------------------ the wiring

let installed: ThumbnailDeps | null = null;

/** Test hook: the tables and store the thumbnail route reads, or null for the backend's. Never called from app code. */
export function setThumbnailDepsForTests(deps: ThumbnailDeps | null): void {
  installed = deps;
}

/** This process's thumbnail deps, or null when no owner store is wired (files mode without the dev store). */
export async function thumbnailDeps(backend: DataBackend = selectDataBackend()): Promise<ThumbnailDeps | null> {
  if (installed) return installed;
  const { ownerBytesFor, photoTablesFor } = await import("./wiring");
  if (backend === "files") {
    try {
      return { tables: photoTablesFor("files"), bytes: ownerBytesFor("files") };
    } catch {
      return null;
    }
  }
  const { photoTablesFrom } = await import("./tables");
  return { tables: photoTablesFrom(storeDb()), bytes: ownerBytesFor("postgres") };
}
