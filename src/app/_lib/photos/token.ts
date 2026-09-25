import { createHash, randomBytes } from "node:crypto";

/**
 * The owner photo link's credential. ADR-0019 decision 1, migration 0012.
 *
 * 16 random bytes, written as 22 base64url characters, the only secret in
 * `/u/<token>`. Only its SHA-256 is ever stored (`photo_requests.token_sha256`);
 * the plaintext exists in the mint CLI's one line of output and in the
 * message the operator sends. A plain SHA-256 is the right digest here, not a
 * slow password hash: the input is 128 random bits, not something a person
 * chose, so there is no dictionary to slow down.
 *
 * Nothing in this module, or anywhere that calls it, logs, echoes or stores
 * the plaintext. A token that is not exactly the minted shape never reaches
 * a lookup: `photoLinkDigest` answers null and the caller refuses with the
 * same 404 an unknown link gets.
 */

export const PHOTO_LINK_TOKEN_BYTES = 16;

/** base64url of 16 bytes, no padding. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{22}$/;

/** A link dies at the first of these (ADR-0019 decision 1); 0012 CHECKs the first two. */
export const PHOTO_LINK_TTL_DAYS = 14;
export const PHOTO_LINK_MAX_PHOTOS = 24;

/** ADR-0019 decision 3's caps, checked here before the body and again by 0012's trigger. */
export const PHOTOS_PER_SLOT = 3;
export const LIVE_OWNER_PHOTOS_PER_TENANT = 60;

/** One original per post on the plain-form path (ADR-0019 decision 2). */
export const PHOTO_MAX_BYTES = 4 * 1024 * 1024;
/** The multipart framing around one file and two short fields, never more. */
export const PHOTO_FORM_OVERHEAD_BYTES = 16 * 1024;

export interface MintedToken {
  /** Print once, send once, never store. */
  readonly token: string;
  /** What `photo_requests.token_sha256` holds. */
  readonly sha256: string;
}

export function mintPhotoLinkToken(random: (size: number) => Uint8Array = randomBytes): MintedToken {
  const bytes = random(PHOTO_LINK_TOKEN_BYTES);
  if (bytes.length !== PHOTO_LINK_TOKEN_BYTES) throw new Error("photo link token: wrong byte count from the random source");
  const token = Buffer.from(bytes).toString("base64url");
  return { token, sha256: sha256Hex(token) };
}

/** The stored digest for a presented token, or null when it is not the minted shape. */
export function photoLinkDigest(presented: string): string | null {
  if (!TOKEN_SHAPE.test(presented)) return null;
  return sha256Hex(presented);
}

export function photoLinkExpiry(from: Date): Date {
  return new Date(from.getTime() + PHOTO_LINK_TTL_DAYS * 24 * 60 * 60 * 1000);
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
