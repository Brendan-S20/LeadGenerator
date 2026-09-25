/**
 * The storage provider's interfaces: the stock bytes store (ADR-0020
 * decisions 1 and 3, INV-29 condition S8) first, the owner photo store
 * (ADR-0019 decisions 3 and 7) after it. ADR-0005, ADR-0019 decision 3.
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

// ------------------------------------------------------------ owner photos

/**
 * The owner photo store. ADR-0005, ADR-0019 decisions 3, 5 and 7.
 *
 * Every call names the tenant by id, and every object it can reach sits
 * under `owner-photos/<that tenant id>/`: there is no path argument to a
 * write, no list, and a read or remove under another tenant is refused
 * before any request. The paths are built here from two lowercase uuids and
 * nothing else (`storage/paths.ts` documents the layout).
 *
 * `put` is ADR-0019 decision 3's storage end, in its fixed order, and nothing
 * touches the bucket until every check has passed: size cap, magic bytes
 * (JPEG, PNG or WebP; HEIC, AVIF, GIF, TIFF, SVG, PDF and BMP are named and
 * refused), decode under 40 MP as a still image, short edge at least 720 px,
 * then orient, sRGB, fit inside 2560 px, and encode a JPEG master from raw
 * pixels with no metadata at all. The bytes handed in are never stored and
 * never kept: they are decoded, and only the master is written. It writes
 * the master only. Variants are made at approval (ADR-0019 decision 7) by
 * `writeVariants`, from the stored master.
 */
export interface OwnerBytesStore {
  put(args: OwnerPhotoPut): Promise<OwnerPhotoStored>;
  /**
   * The 640, 1280 and 1920 wide AVIF and WebP variants of a stored master,
   * each width only when the master is at least that wide. Idempotent: the
   * encode is deterministic, so a second call finds identical bytes and
   * passes. `not_found` when no master is stored.
   */
  writeVariants(ref: OwnerPhotoRef): Promise<OwnerVariantsWritten>;
  /**
   * One variant's stored bytes for the gated serving route, or null when no
   * object is at the path. Variant paths only, and only under `tenantId`:
   * the master, another tenant's path and anything outside the bucket are
   * `invalid_request` before any request. The content type comes from the
   * path, never from Storage's answer.
   */
  read(args: { tenantId: string; path: string }): Promise<StockVariantObject | null>;
  /**
   * The operator's review thumbnail (ADR-0019 decision 6, INV-28 clause 5):
   * the stored master of one media id, decoded and downscaled in memory to
   * at most `OWNER_THUMBNAIL_MAX_PX` (320) px wide, as WebP. Never stored,
   * never cached, nothing written, so a pending photo, which has no variants
   * until approval (decision 7), can be looked at without a write from the
   * back house. Null when no master is stored. `invalid_request` for a ref
   * that is not two lowercase uuids, as `writeVariants` does. Tenant scoped
   * like `read`: the master's path is built from this ref's own tenant id and
   * media id and nothing else. No metadata is written into the thumbnail.
   */
  readThumbnail(ref: OwnerPhotoRef): Promise<StockVariantObject | null>;
  /**
   * Deletes the master and every variant under one media id: ADR-0019
   * decision 3's "deleting the object if the insert fails", and later the
   * rejected-photo sweep and withdrawal (slice C). Exact keys only, never a
   * prefix or a list. Absent objects are not an error. The caller owns the
   * question of whether a row still points here; the store cannot see rows.
   */
  remove(ref: OwnerPhotoRef): Promise<void>;
}

/** The read-only review capability, by itself (declared first in the app's `photos/thumbnail.ts`). */
export type OwnerThumbnailReader = Pick<OwnerBytesStore, "readThumbnail">;

export interface OwnerPhotoRef {
  /** `tenants.id`, a lowercase uuid. Never a slug. */
  readonly tenantId: string;
  /** The `media` row id the photo will be stored under, a lowercase uuid. */
  readonly mediaId: string;
}

export interface OwnerPhotoPut extends OwnerPhotoRef {
  /**
   * The uploaded bytes. Decoded, never stored, never logged. There is no
   * content type or file name argument on purpose: the magic bytes decide
   * the format (ADR-0019 decision 3), and a file name can be the customer's
   * address.
   */
  readonly bytes: Uint8Array;
}

/** What `put` stored, for the media row (ADR-0019 decision 5). */
export interface OwnerPhotoStored {
  /** `owner-photos/<tenant id>/<media id>/master.jpg`, the row's `storage_path`. */
  readonly storagePath: string;
  readonly contentType: "image/jpeg";
  /** The master's pixel size once oriented: the row's `width` and `height`. */
  readonly width: number;
  readonly height: number;
  /** The master's size in bytes: the row's `bytes`. */
  readonly byteLength: number;
  /**
   * SHA-256 of the master's bytes, lowercase hex: the row's `content_sha256`.
   * The same upload re-encodes to the same master under the same codec
   * build, so a repeat gives the same hash.
   */
  readonly sha256: string;
}

export interface OwnerVariantsWritten {
  /** Widths ascending; each has an AVIF and a WebP. */
  readonly widths: readonly StockVariantWidth[];
  readonly paths: readonly string[];
}
