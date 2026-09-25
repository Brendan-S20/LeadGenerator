/**
 * The sanitizing re-encode. ADR-0019 decision 3, ADR-0020 decision 1, INV-29
 * condition S8. Shared by the live store and the fake, so the bytes a test
 * reads back are the bytes production would store.
 *
 * In order, and nothing is encoded until every check before it passes:
 *   1. The credit: a photographer's name and an https page URL, both present
 *      (a put missing either is refused before the bytes are looked at).
 *   2. Size: at most `MAX_STOCK_BYTES`, the adapter's own download cap.
 *   3. Magic bytes JPEG, PNG or WebP, and equal to the declared type
 *      (never the extension or a Content-Type alone).
 *   4. Decode, still image only, under `STOCK_MAX_INPUT_PIXELS`, failing on
 *      any decoder warning.
 *   5. Orient, convert to sRGB, fit inside `STOCK_MASTER_MAX_PX`, and take the
 *      result as raw 8-bit pixels. This is the sanitizer: every rendition is
 *      encoded from those pixels, so no container byte, no metadata block and
 *      no trailing payload of the original can reach storage.
 *   6. At least `STOCK_MIN_SOURCE_WIDTH` wide after orientation, so the 1920
 *      variant is never an upscale (ADR-0020 decision 1).
 *   7. Encode: the 1280 WebP first, down a quality ladder until it is under
 *      its 150 KB budget (ADR-0020 decision 1), then the other variants and
 *      the master. Every rendition carries one XMP packet built here from
 *      the credit: `dc:creator`, `dc:source` and `xmpRights:WebStatement`.
 */

import { createHash } from "node:crypto";
import sharp, { type Sharp } from "sharp";
import { MAX_STOCK_BYTES, sniffImageType } from "../stock/provenance";
import { StorageError } from "./errors";
import { extensionFor, parseStockStoragePath, STOCK_PHOTOS_BUCKET, STOCK_VARIANT_FORMATS, STOCK_VARIANT_WIDTHS, variantName } from "./paths";
import type { StockBytesContentType, StockBytesPut, StockCredit, StockRendition, StockVariantFormat, StockVariantWidth } from "./types";

/** ADR-0019 decision 3's decode ceiling. A Pexels original over 40 MP is refused, not downsampled on read. */
export const STOCK_MAX_INPUT_PIXELS = 40_000_000;
/** ADR-0020 decision 1: the master is at most 2560 px on its long edge. */
export const STOCK_MASTER_MAX_PX = 2560;
/** The widest variant. A narrower source would make `1920.avif` and `1920.webp` upscales. */
export const STOCK_MIN_SOURCE_WIDTH = 1920;
/** ADR-0020 decision 1: "the 1280 WebP at most 150 KB". Decimal kilobytes, the stricter reading. */
export const STOCK_W1280_WEBP_MAX_BYTES = 150_000;

export const STOCK_WEBP_QUALITY_LADDER: readonly number[] = [78, 70, 62, 54];
export const STOCK_WEBP_QUALITY = 78;
export const STOCK_AVIF_QUALITY = 50;
export const STOCK_MASTER_JPEG_QUALITY = 85;
export const STOCK_MASTER_WEBP_QUALITY = 85;

const MAX_NAME_LENGTH = 200;
const MAX_URL_LENGTH = 2048;
const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const CONTENT_TYPES: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "image/webp"]);

// -------------------------------------------------------------- the checks

/**
 * The credit, or a refusal naming the field. `pagePrefix`, when given, is a
 * prefix the page URL must carry (the live store passes Pexels' own).
 */
export function checkCredit(credit: StockCredit | undefined | null, pagePrefix?: string): StockCredit {
  const name = typeof credit?.photographerName === "string" ? credit.photographerName.trim() : "";
  if (name === "") {
    throw new StorageError("invalid_request", "credit.photographerName is missing; every stock rendition carries the photographer (INV-29 S8).");
  }
  if (name.length > MAX_NAME_LENGTH || CONTROL.test(name)) {
    throw new StorageError("invalid_request", "credit.photographerName is too long or carries control characters.");
  }
  const raw = typeof credit?.pageUrl === "string" ? credit.pageUrl.trim() : "";
  if (raw === "") {
    throw new StorageError("invalid_request", "credit.pageUrl is missing; every stock rendition carries the photo's page (INV-29 S8).");
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new StorageError("invalid_request", "credit.pageUrl is not a URL.");
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || raw.length > MAX_URL_LENGTH || /\s/.test(raw) || CONTROL.test(raw)) {
    throw new StorageError("invalid_request", "credit.pageUrl must be a plain https URL.");
  }
  if (pagePrefix !== undefined && !raw.startsWith(pagePrefix)) {
    throw new StorageError("invalid_request", "credit.pageUrl is not a page on the licensed provider's site.");
  }
  return { photographerName: name, pageUrl: raw };
}

/** The parsed master path, refusing anything outside the stock bucket or disagreeing with the type. */
export function checkPath(storagePath: string, contentType: StockBytesContentType): { id: string } {
  if (!CONTENT_TYPES.has(contentType)) {
    throw new StorageError("invalid_request", "contentType must be image/jpeg, image/png or image/webp.");
  }
  const parsed = typeof storagePath === "string" ? parseStockStoragePath(storagePath) : null;
  if (!parsed) {
    throw new StorageError(
      "invalid_request",
      `storagePath must be ${STOCK_PHOTOS_BUCKET}/<library id>/source.<jpg|png|webp>; this store reaches no other bucket or path.`,
    );
  }
  if (parsed.extension !== extensionFor(contentType)) {
    throw new StorageError("invalid_request", "storagePath's extension does not match contentType.");
  }
  return { id: parsed.id };
}

// ----------------------------------------------------------------- the XMP

function xmlEscape(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

function xmlUnescape(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * One XMP packet carrying the credit and nothing else. `dc:creator` is the
 * IPTC Core Creator; `dc:source` and `xmpRights:WebStatement` both name the
 * photo's Pexels page, where its licence is stated.
 */
export function stockCreditXmp(credit: StockCredit): string {
  const name = xmlEscape(credit.photographerName);
  const page = xmlEscape(credit.pageUrl);
  return [
    '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmpRights="http://ns.adobe.com/xap/1.0/rights/">',
    `<dc:creator><rdf:Seq><rdf:li>${name}</rdf:li></rdf:Seq></dc:creator>`,
    `<dc:source>${page}</dc:source>`,
    `<xmpRights:WebStatement>${page}</xmpRights:WebStatement>`,
    "</rdf:Description>",
    "</rdf:RDF>",
    "</x:xmpmeta>",
    '<?xpacket end="w"?>',
  ].join("");
}

export interface ReadBackMetadata {
  /** `dc:creator`, or null when absent. */
  readonly photographerName: string | null;
  /** `dc:source`, or null when absent. */
  readonly pageUrl: string | null;
  /** `xmpRights:WebStatement`, or null when absent. */
  readonly webStatement: string | null;
  readonly hasExif: boolean;
  readonly hasIcc: boolean;
  readonly hasIptc: boolean;
  readonly format: string | null;
  readonly width: number | null;
  readonly height: number | null;
}

/**
 * Reads a rendition's metadata back out of its bytes. The S8 test uses it,
 * and an audit can: it decodes the container's own XMP block with the image
 * decoder, not by trusting anything the store recorded elsewhere.
 */
export async function readStockMetadata(bytes: Uint8Array): Promise<ReadBackMetadata> {
  const meta = await sharp(bytes).metadata();
  const xmp = meta.xmp ? Buffer.from(meta.xmp).toString("utf8") : "";
  const pick = (pattern: RegExp): string | null => {
    const match = pattern.exec(xmp);
    return match?.[1] !== undefined ? xmlUnescape(match[1]) : null;
  };
  return {
    photographerName: pick(/<dc:creator>\s*<rdf:Seq>\s*<rdf:li[^>]*>([^<]*)<\/rdf:li>/),
    pageUrl: pick(/<dc:source>([^<]*)<\/dc:source>/),
    webStatement: pick(/<xmpRights:WebStatement>([^<]*)<\/xmpRights:WebStatement>/),
    hasExif: meta.exif !== undefined && meta.exif.length > 0,
    hasIcc: meta.icc !== undefined && meta.icc.length > 0,
    hasIptc: meta.iptc !== undefined && meta.iptc.length > 0,
    format: meta.format ?? null,
    width: meta.width ?? null,
    height: meta.height ?? null,
  };
}

// -------------------------------------------------------------- the encode

interface Pixels {
  readonly data: Buffer;
  readonly width: number;
  readonly height: number;
  readonly channels: 1 | 2 | 3 | 4;
}

const DECODE = { limitInputPixels: STOCK_MAX_INPUT_PIXELS, failOn: "warning" as const };

function decoderRefusal(error: unknown): StorageError {
  const message = error instanceof Error ? error.message : "";
  // sharp's own wording for the pixel ceiling; matched, never echoed.
  if (/pixel limit/i.test(message)) {
    return new StorageError("too_large", `The image is over ${STOCK_MAX_INPUT_PIXELS} pixels, the boundary's decode ceiling (ADR-0019 decision 3).`);
  }
  return new StorageError("undecodable", "The decoder refused the bytes (corrupt, truncated or not a still image).");
}

async function decodeToPixels(bytes: Uint8Array, contentType: StockBytesContentType): Promise<Pixels> {
  if (bytes.length === 0) throw new StorageError("invalid_request", "bytes is empty.");
  if (bytes.length > MAX_STOCK_BYTES) throw new StorageError("too_large", `bytes is over ${MAX_STOCK_BYTES}, the adapter's download cap.`);
  const sniffed = sniffImageType(bytes);
  if (sniffed === null) throw new StorageError("unsupported_image", "The magic bytes are not JPEG, PNG or WebP.");
  if (sniffed !== contentType) throw new StorageError("unsupported_image", "The magic bytes do not match the declared contentType.");

  const input = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pages: number;
  let format: string | undefined;
  try {
    const meta = await sharp(input, DECODE).metadata();
    pages = meta.pages ?? 1;
    format = meta.format;
  } catch (error) {
    throw decoderRefusal(error);
  }
  const expected = contentType === "image/jpeg" ? "jpeg" : contentType === "image/png" ? "png" : "webp";
  if (format !== expected) throw new StorageError("unsupported_image", "The decoder read a different format than the magic bytes named.");
  if (pages > 1) throw new StorageError("unsupported_image", "An animated or multi-page image is not a stock photo.");

  try {
    const { data, info } = await sharp(input, DECODE)
      .rotate()
      .resize({ width: STOCK_MASTER_MAX_PX, height: STOCK_MASTER_MAX_PX, fit: "inside", withoutEnlargement: true })
      .toColourspace("srgb")
      .raw({ depth: "uchar" })
      .toBuffer({ resolveWithObject: true });
    const channels = info.channels as Pixels["channels"];
    return { data, width: info.width, height: info.height, channels };
  } catch (error) {
    throw decoderRefusal(error);
  }
}

function fromPixels(pixels: Pixels): Sharp {
  return sharp(pixels.data, { raw: { width: pixels.width, height: pixels.height, channels: pixels.channels } });
}

async function encodeVariant(
  pixels: Pixels,
  width: StockVariantWidth,
  format: StockVariantFormat,
  quality: number,
  xmp: string,
): Promise<{ data: Buffer; width: number; height: number }> {
  const resized = fromPixels(pixels).resize({ width, withoutEnlargement: true });
  const encoded = format === "avif" ? resized.avif({ quality }) : resized.webp({ quality });
  const { data, info } = await encoded.withXmp(xmp).toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

async function encodeMaster(pixels: Pixels, contentType: StockBytesContentType, xmp: string): Promise<{ data: Buffer; width: number; height: number }> {
  const base = fromPixels(pixels);
  const encoded =
    contentType === "image/jpeg"
      ? base.flatten({ background: "#ffffff" }).jpeg({ quality: STOCK_MASTER_JPEG_QUALITY, mozjpeg: true })
      : contentType === "image/png"
        ? base.png({ compressionLevel: 9 })
        : base.webp({ quality: STOCK_MASTER_WEBP_QUALITY });
  const { data, info } = await encoded.withXmp(xmp).toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/**
 * Every rendition for one put, variants first (widths ascending, AVIF then
 * WebP) and the master last, which is the order the stores write them in.
 * Throws `StorageError` before encoding anything if a check fails.
 */
export async function renderStockRenditions(args: StockBytesPut, options: { pagePrefix?: string } = {}): Promise<StockRendition[]> {
  const credit = checkCredit(args.credit, options.pagePrefix);
  const { id } = checkPath(args.storagePath, args.contentType);
  if (!(args.bytes instanceof Uint8Array)) throw new StorageError("invalid_request", "bytes must be a Uint8Array.");

  const pixels = await decodeToPixels(args.bytes, args.contentType);
  if (pixels.width < STOCK_MIN_SOURCE_WIDTH) {
    throw new StorageError("below_floor", `The image is under ${STOCK_MIN_SOURCE_WIDTH} px wide once oriented, so the widest variant would be an upscale.`);
  }
  const xmp = stockCreditXmp(credit);
  const dir = `${STOCK_PHOTOS_BUCKET}/${id}`;

  // The budgeted rendition first, so an over-budget photo fails before the
  // slower AVIF encodes run.
  let budgeted: { data: Buffer; width: number; height: number } | null = null;
  for (const quality of STOCK_WEBP_QUALITY_LADDER) {
    const attempt = await encodeVariant(pixels, 1280, "webp", quality, xmp);
    if (attempt.data.length <= STOCK_W1280_WEBP_MAX_BYTES) {
      budgeted = attempt;
      break;
    }
  }
  if (!budgeted) {
    throw new StorageError(
      "over_budget",
      `1280.webp stays over ${STOCK_W1280_WEBP_MAX_BYTES} bytes at quality ${STOCK_WEBP_QUALITY_LADDER.at(-1)} (ADR-0020 decision 1).`,
    );
  }

  const renditions: StockRendition[] = [];
  for (const width of STOCK_VARIANT_WIDTHS) {
    for (const format of STOCK_VARIANT_FORMATS) {
      const name = variantName(width, format);
      const encoded =
        width === 1280 && format === "webp"
          ? budgeted
          : await encodeVariant(pixels, width, format, format === "avif" ? STOCK_AVIF_QUALITY : STOCK_WEBP_QUALITY, xmp);
      renditions.push({
        name,
        path: `${dir}/${name}`,
        contentType: format === "avif" ? "image/avif" : "image/webp",
        width: encoded.width,
        height: encoded.height,
        bytes: new Uint8Array(encoded.data),
      });
    }
  }
  const master = await encodeMaster(pixels, args.contentType, xmp);
  renditions.push({
    name: "master",
    path: args.storagePath,
    contentType: args.contentType,
    width: master.width,
    height: master.height,
    bytes: new Uint8Array(master.data),
  });
  return renditions;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && sha256Hex(a) === sha256Hex(b);
}
