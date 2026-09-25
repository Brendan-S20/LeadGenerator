/**
 * Stock object paths. Pure, no runtime dependency: the pipeline imports this
 * to name the variants a band serves (ADR-0020 decision 5), and the store
 * uses it to refuse any path outside the stock bucket.
 *
 * Layout under the private bucket `stock-photos`, one directory per library
 * row id (0011's `stock_photos_storage_under_own_id`):
 *
 *   stock-photos/<id>/source.<ext>   the sanitized master, at most 2560 px,
 *                                    in the format its extension names. Never
 *                                    the bytes as received, despite the name:
 *                                    the path is the library row's, fixed at
 *                                    fetch, and the re-encode is the boundary.
 *   stock-photos/<id>/<W>.<fmt>      W in 640, 1280, 1920; fmt avif or webp.
 *
 * The variant file name is exactly the last segment of the renderer's band
 * URL, `/_media/<tenant media id>/<W>.<fmt>` (ADR-0020 decision 5). A serving
 * route resolves that URL by reading the tenant `media` row for the id, then
 * `stockVariantPath(row.storagePath, W, fmt)`: the row's `storage_path` is
 * the master's, under the library row id (0011 ties both to it), so every
 * variant is derived from the row and nothing extra is stored on it.
 */

import type { StockBytesContentType, StockRenditionName, StockVariantFormat, StockVariantWidth } from "./types";

/** ADR-0020 decision 3. The only bucket this store can address. */
export const STOCK_PHOTOS_BUCKET = "stock-photos";

/** ADR-0019 decision 7, ADR-0020 decision 1. */
export const STOCK_VARIANT_WIDTHS: readonly StockVariantWidth[] = [640, 1280, 1920];
export const STOCK_VARIANT_FORMATS: readonly StockVariantFormat[] = ["avif", "webp"];

const EXTENSIONS: Readonly<Record<StockBytesContentType, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const STORAGE_PATH = /^stock-photos\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/source\.(jpg|png|webp)$/;

export interface ParsedStockPath {
  /** The library row id. */
  readonly id: string;
  readonly extension: string;
}

/** The library id and extension of a master path, or null for anything else. Lowercase uuid only, as Postgres renders it. */
export function parseStockStoragePath(storagePath: string): ParsedStockPath | null {
  const match = STORAGE_PATH.exec(storagePath);
  if (!match?.[1] || !match[2]) return null;
  return { id: match[1], extension: match[2] };
}

export function extensionFor(contentType: StockBytesContentType): string {
  return EXTENSIONS[contentType];
}

export function variantName(width: StockVariantWidth, format: StockVariantFormat): StockRenditionName {
  return `${width}.${format}` as StockRenditionName;
}

/**
 * The path of one variant, in the same `stock-photos/<id>/...` form as the
 * master's. Null when `storagePath` is not a stock master path.
 */
export function stockVariantPath(storagePath: string, width: StockVariantWidth, format: StockVariantFormat): string | null {
  const parsed = parseStockStoragePath(storagePath);
  if (!parsed) return null;
  return `${STOCK_PHOTOS_BUCKET}/${parsed.id}/${variantName(width, format)}`;
}

const VARIANT_PATH = /^stock-photos\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(640|1280|1920)\.(avif|webp)$/;

/** The library id, width and format of a variant path, or null for anything else, the master included. */
export function parseStockVariantPath(path: string): { id: string; width: StockVariantWidth; format: StockVariantFormat } | null {
  const match = VARIANT_PATH.exec(path);
  if (!match?.[1] || !match[2] || !match[3]) return null;
  return { id: match[1], width: Number(match[2]) as StockVariantWidth, format: match[3] as StockVariantFormat };
}

/** Every variant path for a master path, widths ascending, AVIF before WebP. Empty for a non-stock path. */
export function stockVariantPaths(storagePath: string): { width: StockVariantWidth; format: StockVariantFormat; path: string }[] {
  if (!parseStockStoragePath(storagePath)) return [];
  const out: { width: StockVariantWidth; format: StockVariantFormat; path: string }[] = [];
  for (const width of STOCK_VARIANT_WIDTHS) {
    for (const format of STOCK_VARIANT_FORMATS) out.push({ width, format, path: stockVariantPath(storagePath, width, format) as string });
  }
  return out;
}

/** The key inside the bucket: the path without its `stock-photos/` prefix. */
export function objectKey(path: string): string {
  return path.slice(STOCK_PHOTOS_BUCKET.length + 1);
}
