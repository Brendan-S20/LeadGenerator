import { DbError } from "./errors";
import { isValidInstant } from "./rules";
import type { TakedownRelationship, TakedownRequestInput, TakedownResolution, TakedownResolveInput, TakedownScope } from "./types";

/**
 * Issue #98, item 5: a business asking us to take its outreach site down. The
 * table name, the lists and the lengths are kept in step with
 * 0039_outreach_publish.sql (outreach-publish-migration.test.ts) and, for the
 * scope, target, media id and the wider resolution list, with
 * 0067_takedown_scope_and_photo_holds.sql (takedown-scope-migration.test.ts),
 * so the fake refuses what the database refuses.
 */

export const TAKEDOWN_REQUESTS_TABLE = "takedown_requests";

export const TAKEDOWN_RELATIONSHIPS: readonly TakedownRelationship[] = ["owner", "staff", "other"];
export const TAKEDOWN_RESOLUTIONS: readonly TakedownResolution[] = ["taken_offline", "declined", "photo_removed", "text_fixed"];
/** Issue #257, 0067. The first is the column default, so every row before 0067 reads as a whole-site request. */
export const TAKEDOWN_SCOPES: readonly TakedownScope[] = ["site", "photo", "text"];
export const TAKEDOWN_TARGET_MAX = 500;
export const TAKEDOWN_NAME_MAX = 120;
export const TAKEDOWN_EMAIL_MAX = 320;
export const TAKEDOWN_MESSAGE_MAX = 1000;
export const TAKEDOWN_ACTOR_MAX = 128;

function refuse(op: string, detail: string): never {
  throw new DbError("invalid_request", op, {}, detail);
}

export function validTakedownRequest(op: string, input: TakedownRequestInput): TakedownRequestInput {
  if (!(input.at instanceof Date) || !isValidInstant(input.at)) refuse(op, "at must be a valid instant.");
  const name = typeof input.requesterName === "string" ? input.requesterName.trim() : "";
  if (name.length < 1 || name.length > TAKEDOWN_NAME_MAX || /[\0\r\n]/.test(name)) refuse(op, "requesterName is outside its allowed length.");
  const email = typeof input.requesterEmail === "string" ? input.requesterEmail.trim() : "";
  if (email.length < 3 || email.length > TAKEDOWN_EMAIL_MAX || email.indexOf("@") < 1 || /\s/.test(email)) refuse(op, "requesterEmail is not an address.");
  if (!TAKEDOWN_RELATIONSHIPS.includes(input.relationship)) refuse(op, "relationship is not one of the allowed values.");
  const message = input.message === null || input.message.trim() === "" ? null : input.message.trim();
  if (message !== null && (message.length > TAKEDOWN_MESSAGE_MAX || message.includes("\0"))) refuse(op, "message is too long.");
  const scope = input.scope ?? "site";
  if (!TAKEDOWN_SCOPES.includes(scope)) refuse(op, "scope is not one of the allowed values.");
  const target = input.target === undefined || input.target === null || input.target.trim() === "" ? null : input.target.trim();
  if (target !== null && (target.length > TAKEDOWN_TARGET_MAX || /[\0\r\n]/.test(target))) refuse(op, "target is too long or not one line.");
  if (scope !== "site" && target === null) refuse(op, "target is required for a photo or text request.");
  const mediaId = input.mediaId ?? null;
  if (mediaId !== null && (scope !== "photo" || !LOWER_UUID.test(mediaId))) refuse(op, "mediaId is only for a photo request, as a uuid.");
  return { requesterName: name, requesterEmail: email, relationship: input.relationship, message, at: input.at, scope, target, mediaId };
}

const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function validTakedownResolve(op: string, input: TakedownResolveInput): TakedownResolveInput {
  if (!(input.at instanceof Date) || !isValidInstant(input.at)) refuse(op, "at must be a valid instant.");
  if (!TAKEDOWN_RESOLUTIONS.includes(input.resolution)) refuse(op, "resolution is not one of the allowed values.");
  const by = typeof input.resolvedBy === "string" ? input.resolvedBy.trim() : "";
  if (by.length < 1 || by.length > TAKEDOWN_ACTOR_MAX) refuse(op, "resolvedBy is blank or too long.");
  return { resolution: input.resolution, resolvedBy: by, at: input.at };
}

/** Open first, then oldest first: the order the ops queue reads in. */
export function compareTakedownRows(a: { resolvedAt: string | null; receivedAt: string; id: string }, b: { resolvedAt: string | null; receivedAt: string; id: string }): number {
  const ao = a.resolvedAt === null ? 0 : 1;
  const bo = b.resolvedAt === null ? 0 : 1;
  if (ao !== bo) return ao - bo;
  if (a.receivedAt !== b.receivedAt) return a.receivedAt < b.receivedAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
