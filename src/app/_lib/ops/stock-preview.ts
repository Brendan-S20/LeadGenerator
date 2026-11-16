import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { stockTablesFrom, type StockPhotoRow, type StockTables } from "@/app/_lib/media/stock-tables";
import { parseStockStoragePath, stockVariantPath } from "@/lib/providers/storage/paths";
import type { StockBytesStore, StockVariantObject } from "@/lib/providers/storage/types";

/**
 * Issue #171: one stock library photo's stored rendition, for the operator's
 * review in Media, so the reviewer sees the image itself before deciding,
 * not a row of text. Read only.
 *
 * What it serves, and nothing else:
 *   - a WebP variant the store already made at fetch (640 for the grid, 1280
 *     for the review panel, 1920 for "open full size"); never the master,
 *     which `StockBytesStore.read` refuses by construction;
 *   - of a library row that is pending, approved or withdrawn. A rejected
 *     row's bytes are deleted on reject (`removeRejected`), so it is refused
 *     before any read;
 *   - only when the row's `storage_path` sits under its own id (0011).
 *
 * The bytes are the photo as our own private bucket holds it; no Pexels URL
 * is fetched or redirected to (INV-29, bound 2's self-hosting). The route that
 * answers with these bytes checks the operator session first
 * (`/ops/media/stock/[id]/[file]`).
 */

export const STOCK_PREVIEW_FILES = ["640.webp", "1280.webp", "1920.webp"] as const;
export type StockPreviewFile = (typeof STOCK_PREVIEW_FILES)[number];

const PREVIEWABLE: ReadonlySet<StockPhotoRow["status"]> = new Set(["pending", "approved", "withdrawn"]);
const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface StockPreviewDeps {
  readonly tables: Pick<StockTables, "stockPhotos">;
  readonly bytes: Pick<StockBytesStore, "read">;
}

export type StockPreviewOutcome =
  | { readonly kind: "ok"; readonly object: StockVariantObject }
  | { readonly kind: "not_found" }
  | { readonly kind: "unavailable" };

/** Whether a photo in this status has stored renditions to show. */
export function stockPreviewable(status: StockPhotoRow["status"]): boolean {
  return PREVIEWABLE.has(status);
}

/** The ops URL of one rendition. */
export function stockPreviewHref(id: string, file: StockPreviewFile): string {
  return `/ops/media/stock/${id}/${file}`;
}

function isWebp(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
}

export async function resolveStockPreview(id: unknown, file: unknown, deps: StockPreviewDeps): Promise<StockPreviewOutcome> {
  if (typeof id !== "string" || !LOWER_UUID.test(id)) return { kind: "not_found" };
  if (typeof file !== "string" || !(STOCK_PREVIEW_FILES as readonly string[]).includes(file)) return { kind: "not_found" };
  let row: StockPhotoRow | null;
  try {
    row = await deps.tables.stockPhotos.getById(id);
  } catch {
    return { kind: "unavailable" };
  }
  if (!row || row.id !== id || !stockPreviewable(row.status)) return { kind: "not_found" };
  if (parseStockStoragePath(row.storagePath)?.id !== row.id) return { kind: "not_found" };
  const width = Number(file.split(".")[0]) as 640 | 1280 | 1920;
  const path = stockVariantPath(row.storagePath, width, "webp");
  if (!path) return { kind: "not_found" };
  let object: StockVariantObject | null;
  try {
    object = await deps.bytes.read(path);
  } catch {
    return { kind: "unavailable" };
  }
  if (!object || object.contentType !== "image/webp" || !isWebp(object.bytes)) return { kind: "not_found" };
  return { kind: "ok", object };
}

// ------------------------------------------------------------ the wiring

let installed: StockPreviewDeps | null = null;
let liveBytes: Pick<StockBytesStore, "read"> | null = null;

/** Test hook: the tables and store the preview reads, or null to go back to the backend's. */
export function setStockPreviewDepsForTests(deps: StockPreviewDeps | null): void {
  installed = deps;
}

/**
 * The backend's tables and stock store, or null in files mode, where the
 * stock library does not exist (`loadStockLibraryForOps` says so). The live
 * store is loaded on first use, never at module load, as `/_media` does.
 */
export async function stockPreviewDeps(backend: DataBackend = selectDataBackend()): Promise<StockPreviewDeps | null> {
  if (installed) return installed;
  if (backend === "files") return null;
  if (!liveBytes) {
    const { supabaseStockBytesStore } = await import("@/lib/providers/storage/supabase");
    liveBytes = supabaseStockBytesStore();
  }
  return { tables: stockTablesFrom(storeDb()), bytes: liveBytes };
}
