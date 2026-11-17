import type { StockVariantFormat, StockVariantObject } from "@/lib/providers/storage/types";

/**
 * Issue #257: the plain placeholder a held photo serves as while a take-down
 * request about it is reviewed. One flat neutral fill (#e5e5e5), 48 by 32,
 * in each format `/_media` serves; the slot's own CSS box sizes and covers
 * it, as it does the photo. No picture, no text, no mark: it is not a stock
 * photo and stands in for none (INV-29 bound 8 forbids adding or swapping
 * stock on a published site). Made once with sharp
 * (`sharp({ create: { width: 48, height: 32, channels: 3, background: "#e5e5e5" } })`,
 * WebP quality 80 and AVIF quality 50) and kept here as bytes, so serving it
 * needs no image library and no storage read.
 */

const WEBP =
  "UklGRjQAAABXRUJQVlA4ICgAAADwAgCdASowACAAPm02l0ikIyIhJWgAgA2JaQAAKUNt8AD++NoAAAAA";
const AVIF =
  "AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAANZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAAA+gABAAAAAAAAAB8AAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABhdjAxAAAAAA5waXRtAAAAAAABAAAAVmlwcnAAAAA4aXBjbwAAAAxhdjFDgSACAAAAABRpc3BlAAAAAAAAADAAAAAgAAAAEHBpeGkAAAAAAwgICAAAABZpcG1hAAAAAAAAAAEAAQOBAgMAAAAnbWRhdBIACgk4FS/7SAhoNIAyEBlCYwTAADQAAKxQwA78gYA=";

const bytesOf = (b64: string): Uint8Array => new Uint8Array(Buffer.from(b64, "base64"));

/** The placeholder in this format, a fresh copy each call so no response can alter another's. */
export function placeholderVariant(format: StockVariantFormat): StockVariantObject {
  return { contentType: `image/${format}`, bytes: bytesOf(format === "avif" ? AVIF : WEBP) };
}

/** The alt a held photo's `<img>` carries while it shows the placeholder: empty, so a screen reader passes the plain fill by. */
export const PLACEHOLDER_ALT = "";
