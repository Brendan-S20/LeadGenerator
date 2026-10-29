import { DbError } from "./errors";
import { isValidInstant } from "./rules";
import type { OwnerGalleryAct, OwnerGalleryPairInput } from "./types";

/**
 * Issue #66: the owner's before and after pairs. The table name, the caption
 * length and the pair cap are kept in step with 0041_owner_gallery_pairs.sql
 * (owner-gallery-migration.test.ts).
 */

export const OWNER_GALLERY_TABLE = "owner_gallery_pairs";

/** The same ceiling a confirmed gallery caption has (`GalleryItem.caption` in the site schema). */
export const OWNER_GALLERY_CAPTION_MAX = 120;
export const OWNER_GALLERY_ACTOR_MAX = 128;
/** Pairs per tenant. A record of real jobs, not an archive. */
export const OWNER_GALLERY_MAX_PAIRS = 12;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isGalleryId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function oneLine(op: string, value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new DbError("invalid_request", op, {}, `${field} must be text.`);
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > max || /[\0\r\n]/.test(trimmed)) {
    throw new DbError("invalid_request", op, {}, `${field} is outside its allowed length.`);
  }
  return trimmed;
}

export function validGalleryCaption(op: string, caption: unknown): string {
  return oneLine(op, caption, "caption", OWNER_GALLERY_CAPTION_MAX);
}

export function validGalleryAct(op: string, act: OwnerGalleryAct): OwnerGalleryAct {
  if (!(act.at instanceof Date) || !isValidInstant(act.at)) throw new DbError("invalid_request", op, {}, "at must be a valid instant.");
  return { setBy: oneLine(op, act.setBy, "setBy", OWNER_GALLERY_ACTOR_MAX), at: act.at };
}

export function validGalleryPair(op: string, input: OwnerGalleryPairInput): OwnerGalleryPairInput {
  if (!isGalleryId(input.beforeMediaId) || !isGalleryId(input.afterMediaId)) {
    throw new DbError("invalid_request", op, {}, "beforeMediaId and afterMediaId must be media ids.");
  }
  if (input.beforeMediaId === input.afterMediaId) throw new DbError("invalid_request", op, {}, "A pair needs two different photos.");
  const act = validGalleryAct(op, { setBy: input.setBy, at: input.at });
  return { beforeMediaId: input.beforeMediaId, afterMediaId: input.afterMediaId, caption: validGalleryCaption(op, input.caption), ...act };
}

/** True when `ids` names each of `current` exactly once. */
export function sameIdSet(current: readonly string[], ids: readonly string[]): boolean {
  if (ids.length !== current.length || new Set(ids).size !== ids.length) return false;
  const have = new Set(current);
  return ids.every((id) => have.has(id));
}
