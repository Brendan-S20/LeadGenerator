/**
 * The stock bytes store's interface. ADR-0005, ADR-0019 decision 3, ADR-0020
 * decisions 1 and 3, INV-29 condition S8.
 *
 * Types only, no runtime code: `src/app/_lib/media/stock-tables.ts`
 * re-exports these, and anything may import this file without evaluating the
 * server-only guard in `./supabase`.
 *
 * The store takes no tenant key and can reach nothing but the private
 * `stock-photos` bucket (ADR-0020 decision 3): every path it accepts is
 * `stock-photos/<library row id>/source.<ext>`, parsed and refused otherwise,
 * so it cannot write into `owner-photos` or any other bucket, nor under a
 * slug.
 *
 * `put` is the whole ADR-0019 decision 3 re-encode boundary. It never stores
 * a byte it was handed: the image is decoded to raw pixels, oriented,
 * converted to sRGB and fitted inside 2560 px, and only those pixels are
 * encoded again, as the master at the given path and as 640, 1280 and 1920
 * wide AVIF and WebP beside it. Anything the file carried besides pixels
 * (EXIF, GPS, XMP, IPTC, ICC, comments, a payload appended after the image)
 * does not survive a pixel round trip. Then, per INV-29 S8, the
 * photographer's name and the Pexels page URL are written into every
 * rendition's XMP from the caller's record, never copied from the file.
 */

/** The three image types the boundary decodes, by magic bytes, never by name. */
export type StockBytesContentType = "image/jpeg" | "image/png" | "image/webp";

/**
 * The credit written into every rendition (INV-29 S8, 17 U.S.C. 1202(c)).
 * From OUR library record: the name and page the adapter's provenance
 * record carries, never anything read out of the file.
 */
export interface StockCredit {
  readonly photographerName: string;
  /** The photo's own page on pexels.com. */
  readonly pageUrl: string;
}

export interface StockBytesPut {
  /** `stock-photos/<uuid>/source.<jpg|png|webp>`, the library row's `storage_path`. */
  readonly storagePath: string;
  /** The bytes as received from the provider. Decoded, never stored. */
  readonly bytes: Uint8Array;
  /** Must match both the magic bytes and the path's extension. */
  readonly contentType: StockBytesContentType;
  readonly credit: StockCredit;
}

/**
 * JOIN POINT for `src/app/_lib/media/stock-tables.ts` (declared there first
 * by the platform-engineer, sprint 2026-09-25-q wave 2a, and moved here).
 * `put` resolves once every rendition is stored, the master last, so a
 * master on file means its variants are too. It never overwrites: an object
 * already at a path is accepted only when its bytes are identical (a retry of
 * this same put), and refused as `conflict` otherwise, so reviewed bytes
 * cannot be replaced under an approved library row.
 */
export interface StockBytesStore {
  put(args: StockBytesPut): Promise<void>;
  /**
   * One variant's stored bytes, for the tenant-host `/_media` route (sprint
   * 2026-09-25-q wave 2c), or null when no object is at the path. Variant
   * paths only, `stock-photos/<uuid>/<640|1280|1920>.<avif|webp>`: the master
   * and anything outside the bucket are `invalid_request` before any request,
   * so this can never serve the re-encode's input. The content type comes
   * from the path, never from Storage's answer.
   */
  read(path: string): Promise<StockVariantObject | null>;
}

/** One variant as read back for serving. */
export interface StockVariantObject {
  readonly contentType: "image/avif" | "image/webp";
  readonly bytes: Uint8Array;
}

/** Which rendition an object is. A closed set, so it is safe to log. */
export type StockRenditionName =
  | "master"
  | "640.avif"
  | "640.webp"
  | "1280.avif"
  | "1280.webp"
  | "1920.avif"
  | "1920.webp";

export type StockVariantFormat = "avif" | "webp";

export type StockVariantWidth = 640 | 1280 | 1920;

/** One encoded rendition, ready to store. */
export interface StockRendition {
  readonly name: StockRenditionName;
  /** Full path in the same form as `storagePath`: `stock-photos/<id>/<file>`. */
  readonly path: string;
  readonly contentType: StockBytesContentType | "image/avif";
  readonly width: number;
  readonly height: number;
  readonly bytes: Uint8Array;
}
