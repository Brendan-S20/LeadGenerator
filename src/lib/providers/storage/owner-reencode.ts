/**
 * The owner photo boundary: the sanitizing re-encode for photos an owner
 * uploads through their photo link. ADR-0019 decisions 3 and 7, the
 * ADR-0021 discipline. Shared by the live owner store and the fake, so the
 * bytes a test reads back are the bytes production would store.
 *
 * In order, each step only after every step before it passed, and nothing
 * reaches storage until the last:
 *   1. The ids: tenant and media, both lowercase uuids (the path is built
 *      from them and nothing else).
 *   2. Size: not empty, at most `OWNER_MAX_INPUT_BYTES`. No decoder has run.
 *   3. Magic bytes: JPEG, PNG or WebP. HEIC, AVIF, GIF, TIFF, SVG, PDF and
 *      BMP are named and refused; anything else is refused as unknown. Never
 *      the extension, never a Content-Type. No decoder has run.
 *   4. Header decode: the decoder must read the same format the magic bytes
 *      named, one still frame, at most `OWNER_MAX_INPUT_PIXELS`, and a short
 *      edge of at least `OWNER_MIN_SHORT_EDGE`. No pixel is decoded yet.
 *   5. Pixel decode, failing on any decoder warning: orient, convert to
 *      sRGB, fit inside `OWNER_MASTER_MAX_PX`, and take raw 8-bit pixels.
 *      The short edge is checked again (a panorama past about 3.5 to 1 falls
 *      under the floor once fitted).
 *   6. Encode the JPEG master from those raw pixels.
 *
 * Which formats decode here: this environment's sharp (0.35.4, libvips
 * 8.18.6, libheif 1.23.2) decodes JPEG, PNG, WebP, GIF, TIFF, SVG and, in
 * the HEIF container, AV1 only. It has no HEVC decoder (`heifsave` refuses
 * HEVC and the HEIF loader lists only `.avif`), so a real iPhone HEIC does
 * not decode. That does not decide anything: ADR-0019 decision 3 accepts
 * JPEG, PNG and WebP only and refuses the rest by magic bytes before any
 * decoder sees them, so a HEIC is refused the same way wherever this runs,
 * including on a sharp build that could read it. A probe showed why the
 * order matters: an AVIF with its brand rewritten to `heic` decodes as HEIF,
 * so the decoder's own format answer is not a gate by itself.
 */

import { createHash } from "node:crypto";
import sharp, { type Metadata, type Sharp } from "sharp";
import { StorageError, type RefusedImageFormat } from "./errors";
import { isLowercaseUuid, OWNER_PHOTOS_BUCKET, ownerMasterPath, ownerVariantWidths, STOCK_VARIANT_FORMATS, variantName } from "./paths";
import type { OwnerPhotoPut, OwnerPhotoRef, StockRenditionName, StockVariantFormat, StockVariantWidth } from "./types";

/**
 * The most the store will decode. The upload page caps a request body at
 * 4 MB (ADR-0019 decision 2, under Vercel's 4.5 MB function body limit);
 * this is the storage boundary's own cap, checked before any decoder runs,
 * so a caller that skipped the page's cap still cannot hand the codec more.
 * It bounds input only. What is stored is only this store's encodes, bounded
 * by the bucket's 10 MB object limit: the worst master measured, 2560 by
 * 2560 px of pure noise at quality 90, was 4.9 MB.
 */
export const OWNER_MAX_INPUT_BYTES = 25 * 1024 * 1024;
/** ADR-0019 decision 3: decode under a 40 MP limit. */
export const OWNER_MAX_INPUT_PIXELS = 40_000_000;
/** ADR-0019 decision 3: re-encode to at most 2560 px. */
export const OWNER_MASTER_MAX_PX = 2560;
/**
 * ADR-0019 decision 3: short edge at least 720 px. This is the only size floor
 * this module enforces, the upload floor. The per-slot floors (hero 1600 px
 * long edge and the rest) are enforced in the design layer's `OwnerPhotoPage`
 * (src/lib/design/owner-positions.ts, ADR-0019 decision 7), not here.
 */
export const OWNER_MIN_SHORT_EDGE = 720;
/** The master is the only copy we ever hold (originals are never kept), so it is encoded well above the variants. */
export const OWNER_MASTER_JPEG_QUALITY = 90;
export const OWNER_AVIF_QUALITY = 50;
export const OWNER_WEBP_QUALITY = 78;
/** The review thumbnail's widest edge across (ADR-0019 decision 6; `THUMBNAIL_WIDTH` in the app's thumbnail route). */
export const OWNER_THUMBNAIL_MAX_PX = 320;
export const OWNER_THUMBNAIL_WEBP_QUALITY = 70;
/** A stored master is at most 2560 px of JPEG; a read-back larger than this is not one of ours. */
export const OWNER_MAX_MASTER_BYTES = 25 * 1024 * 1024;

const SCOPE = { scope: "owner" as const };

export type OwnerAcceptedType = "image/jpeg" | "image/png" | "image/webp";

/** One encoded owner rendition, ready to store. */
export interface OwnerRendition {
  readonly name: StockRenditionName;
  /** Full path: `owner-photos/<tenant id>/<media id>/<file>`. */
  readonly path: string;
  readonly contentType: "image/jpeg" | "image/avif" | "image/webp";
  readonly width: number;
  readonly height: number;
  readonly bytes: Uint8Array;
}

// -------------------------------------------------------------- the checks

export function checkRef(ref: OwnerPhotoRef): { tenantId: string; mediaId: string; masterPath: string } {
  if (!isLowercaseUuid(ref?.tenantId)) throw new StorageError("invalid_request", "tenantId must be the tenant's id, a lowercase uuid; never a slug.", SCOPE);
  if (!isLowercaseUuid(ref.mediaId)) throw new StorageError("invalid_request", "mediaId must be a lowercase uuid.", SCOPE);
  return { tenantId: ref.tenantId, mediaId: ref.mediaId, masterPath: ownerMasterPath(ref.tenantId, ref.mediaId) as string };
}

function ascii(bytes: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...bytes.subarray(from, Math.min(to, bytes.length)));
}

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1", "mif2"]);
const AVIF_BRANDS = new Set(["avif", "avis"]);
const GENERIC_HEIF_BRANDS = new Set(["mif1", "msf1", "mif2"]);

/**
 * What the first bytes say the file is. Accepted: JPEG, PNG, WebP. Anything
 * else comes back as the closed name the upload page can put in plain words.
 */
export function sniffOwnerImage(bytes: Uint8Array): { accepted: OwnerAcceptedType } | { refused: RefusedImageFormat } {
  const at = (i: number) => bytes[i];
  if (bytes.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return { accepted: "image/jpeg" };
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && png.every((b, i) => at(i) === b)) return { accepted: "image/png" };
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return { accepted: "image/webp" };

  // ISO base media (HEIF, HEIC, AVIF): a `ftyp` box first, the major brand
  // after it, then the compatible brands up to the box's end.
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === "ftyp") {
    const boxEnd = Math.min(bytes.length, ((at(0) ?? 0) << 24) | ((at(1) ?? 0) << 16) | ((at(2) ?? 0) << 8) | (at(3) ?? 0), 256);
    // The major brand decides; the generic HEIF brands (mif1, msf1) defer
    // to the compatible list, where an AVIF names itself.
    const major = ascii(bytes, 8, 12);
    const compatible: string[] = [];
    for (let i = 16; i + 4 <= boxEnd; i += 4) compatible.push(ascii(bytes, i, i + 4));
    if (AVIF_BRANDS.has(major)) return { refused: "avif" };
    if (HEIC_BRANDS.has(major) && !GENERIC_HEIF_BRANDS.has(major)) return { refused: "heic" };
    if (compatible.some((b) => AVIF_BRANDS.has(b))) return { refused: "avif" };
    if (HEIC_BRANDS.has(major) || compatible.some((b) => HEIC_BRANDS.has(b))) return { refused: "heic" };
    return { refused: "unknown" };
  }
  if (bytes.length >= 6 && (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a")) return { refused: "gif" };
  if (bytes.length >= 4 && (ascii(bytes, 0, 4) === "II*\u0000" || ascii(bytes, 0, 4) === "MM\u0000*")) return { refused: "tiff" };
  if (bytes.length >= 5 && ascii(bytes, 0, 5) === "%PDF-") return { refused: "pdf" };
  if (bytes.length >= 2 && ascii(bytes, 0, 2) === "BM") return { refused: "bmp" };
  const head = Buffer.from(bytes.subarray(0, 1024)).toString("latin1").toLowerCase();
  if (/^(﻿|ï»¿)?\s*</.test(head) && head.includes("<svg")) return { refused: "svg" };
  return { refused: "unknown" };
}

const REFUSED_WORDS: Readonly<Record<RefusedImageFormat, string>> = {
  heic: "HEIC (an iPhone photo format)",
  avif: "AVIF",
  gif: "GIF",
  tiff: "TIFF",
  svg: "SVG",
  pdf: "PDF",
  bmp: "BMP",
  unknown: "not an image we can read",
};

// -------------------------------------------------------------- the decode

interface Pixels {
  readonly data: Buffer;
  readonly width: number;
  readonly height: number;
  readonly channels: 1 | 2 | 3 | 4;
}

const DECODE = { limitInputPixels: OWNER_MAX_INPUT_PIXELS, failOn: "warning" as const };

function decoderRefusal(error: unknown): StorageError {
  const message = error instanceof Error ? error.message : "";
  // sharp's own wording for the pixel ceiling; matched, never echoed.
  if (/pixel limit/i.test(message)) {
    return new StorageError("too_large", `The image is over ${OWNER_MAX_INPUT_PIXELS} pixels, the boundary's decode ceiling (ADR-0019 decision 3).`, SCOPE);
  }
  return new StorageError("undecodable", "The decoder refused the bytes (corrupt, truncated or not a still image).", SCOPE);
}

function shortEdgeRefusal(): StorageError {
  return new StorageError("below_floor", `The photo's short edge is under ${OWNER_MIN_SHORT_EDGE} px (ADR-0019 decision 3).`, SCOPE);
}

/** Steps 2 to 5 of the boundary. Throws before decoding a pixel if any header-level check fails. */
async function decodeOwnerPixels(bytes: Uint8Array): Promise<Pixels> {
  if (!(bytes instanceof Uint8Array)) throw new StorageError("invalid_request", "bytes must be a Uint8Array.", SCOPE);
  if (bytes.length === 0) throw new StorageError("invalid_request", "bytes is empty.", SCOPE);
  if (bytes.length > OWNER_MAX_INPUT_BYTES) throw new StorageError("too_large", `bytes is over ${OWNER_MAX_INPUT_BYTES}, the owner photo store's cap.`, SCOPE);

  const sniffed = sniffOwnerImage(bytes);
  if ("refused" in sniffed) {
    throw new StorageError("unsupported_image", `The file is ${REFUSED_WORDS[sniffed.refused]}; photos must be JPEG, PNG or WebP.`, {
      ...SCOPE,
      refusedFormat: sniffed.refused,
    });
  }

  const input = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let meta: Metadata;
  try {
    meta = await sharp(input, DECODE).metadata();
  } catch (error) {
    throw decoderRefusal(error);
  }
  const expected = sniffed.accepted === "image/jpeg" ? "jpeg" : sniffed.accepted === "image/png" ? "png" : "webp";
  if (meta.format !== expected) throw new StorageError("unsupported_image", "The decoder read a different format than the magic bytes named.", SCOPE);
  if ((meta.pages ?? 1) > 1) throw new StorageError("unsupported_image", "An animated or multi-page image is not a photo.", SCOPE);
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (width * height > OWNER_MAX_INPUT_PIXELS) {
    throw new StorageError("too_large", `The image is over ${OWNER_MAX_INPUT_PIXELS} pixels, the boundary's decode ceiling (ADR-0019 decision 3).`, SCOPE);
  }
  if (Math.min(width, height) < OWNER_MIN_SHORT_EDGE) throw shortEdgeRefusal();

  let pixels: Pixels;
  try {
    const { data, info } = await sharp(input, DECODE)
      .rotate()
      .resize({ width: OWNER_MASTER_MAX_PX, height: OWNER_MASTER_MAX_PX, fit: "inside", withoutEnlargement: true })
      .toColourspace("srgb")
      .raw({ depth: "uchar" })
      .toBuffer({ resolveWithObject: true });
    pixels = { data, width: info.width, height: info.height, channels: info.channels as Pixels["channels"] };
  } catch (error) {
    throw decoderRefusal(error);
  }
  if (Math.min(pixels.width, pixels.height) < OWNER_MIN_SHORT_EDGE) throw shortEdgeRefusal();
  return pixels;
}

function fromPixels(pixels: Pixels): Sharp {
  return sharp(pixels.data, { raw: { width: pixels.width, height: pixels.height, channels: pixels.channels } });
}

// -------------------------------------------------------------- the encode

/*
 * NO METADATA IS WRITTEN INTO AN OWNER PHOTO, AND NONE SHOULD BE ADDED.
 * The stock store writes an XMP credit into every rendition because a Pexels
 * photo is a third party's work and INV-29 S8 requires the photographer and
 * the page to travel with the bytes. An owner photo is the customer's own:
 * there is no third-party attribution to carry, and anything written here
 * could only be something we made up or something copied from the upload
 * (GPS, a camera serial, a name), which is exactly what this boundary exists
 * to remove. So there is no `withXmp`, `withExif`, `withIccProfile` or
 * `keepMetadata` call below, on purpose. Do not "fix" it to match stock.
 */

/** The master: JPEG from raw pixels, alpha flattened onto white, nothing else in the file. */
async function encodeMaster(pixels: Pixels): Promise<{ data: Buffer; width: number; height: number }> {
  const { data, info } = await fromPixels(pixels)
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: OWNER_MASTER_JPEG_QUALITY, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

async function encodeVariant(pixels: Pixels, width: StockVariantWidth, format: StockVariantFormat): Promise<{ data: Buffer; width: number; height: number }> {
  const resized = fromPixels(pixels).resize({ width, withoutEnlargement: true });
  const encoded = format === "avif" ? resized.avif({ quality: OWNER_AVIF_QUALITY }) : resized.webp({ quality: OWNER_WEBP_QUALITY });
  const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * The whole put boundary for one upload: every check, then the master.
 * Throws `StorageError` (scope `owner`) before encoding anything if a check
 * fails. The bytes passed in are only ever read by the decoder.
 */
export async function renderOwnerMaster(args: OwnerPhotoPut): Promise<OwnerRendition> {
  const { masterPath } = checkRef(args);
  const pixels = await decodeOwnerPixels(args.bytes);
  const master = await encodeMaster(pixels);
  return { name: "master", path: masterPath, contentType: "image/jpeg", width: master.width, height: master.height, bytes: new Uint8Array(master.data) };
}

/** Decodes a stored master under the boundary's limits, or `malformed_response`: it must be a JPEG this store wrote. */
async function decodeStoredMaster(master: Uint8Array): Promise<Pixels> {
  const sniffed = sniffOwnerImage(master);
  if (!("accepted" in sniffed) || sniffed.accepted !== "image/jpeg" || master.length > OWNER_MAX_MASTER_BYTES) {
    throw new StorageError("malformed_response", "The stored master is not a JPEG this store wrote.", SCOPE);
  }
  try {
    const { data, info } = await sharp(Buffer.from(master.buffer, master.byteOffset, master.byteLength), DECODE)
      .toColourspace("srgb")
      .raw({ depth: "uchar" })
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height, channels: info.channels as Pixels["channels"] };
  } catch {
    throw new StorageError("malformed_response", "The stored master does not decode.", SCOPE);
  }
}

/**
 * The review thumbnail of a stored master: at most `OWNER_THUMBNAIL_MAX_PX`
 * wide, never upscaled, WebP from raw pixels with no metadata. In memory
 * only; the caller stores nothing.
 */
export async function renderOwnerThumbnail(master: Uint8Array): Promise<Uint8Array> {
  const pixels = await decodeStoredMaster(master);
  const { data } = await fromPixels(pixels)
    .resize({ width: OWNER_THUMBNAIL_MAX_PX, withoutEnlargement: true })
    .webp({ quality: OWNER_THUMBNAIL_WEBP_QUALITY })
    .toBuffer({ resolveWithObject: true });
  return new Uint8Array(data);
}

/**
 * The variants of a stored master, widths ascending, AVIF then WebP. The
 * master is our own encode, but it is decoded under the same limits anyway,
 * and every variant is encoded from raw pixels with no metadata. Widths
 * wider than the master are skipped, never upscaled.
 */
export async function renderOwnerVariants(ref: OwnerPhotoRef, master: Uint8Array): Promise<{ widths: StockVariantWidth[]; renditions: OwnerRendition[] }> {
  const { tenantId, mediaId } = checkRef(ref);
  const pixels = await decodeStoredMaster(master);
  const dir = `${OWNER_PHOTOS_BUCKET}/${tenantId}/${mediaId}`;
  const widths = ownerVariantWidths(pixels.width);
  const out: OwnerRendition[] = [];
  for (const width of widths) {
    for (const format of STOCK_VARIANT_FORMATS) {
      const encoded = await encodeVariant(pixels, width, format);
      const name = variantName(width, format);
      out.push({
        name,
        path: `${dir}/${name}`,
        contentType: format === "avif" ? "image/avif" : "image/webp",
        width: encoded.width,
        height: encoded.height,
        bytes: new Uint8Array(encoded.data),
      });
    }
  }
  return { widths, renditions: out };
}
