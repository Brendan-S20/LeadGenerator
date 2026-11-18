import { randomUUID } from "node:crypto";
import { DbError } from "./errors";
import { isValidInstant } from "./rules";
import type { SitePhotoHoldInput, SitePhotoHoldOutcome, SitePhotoHoldRelease, SitePhotoHoldRow, SitePhotoHoldsTable } from "./types";

/**
 * Issue #257: one tenant photo served as a plain placeholder while a
 * take-down request about it is reviewed. The table name, the outcome list
 * and the actor length are kept in step with
 * 0067_takedown_scope_and_photo_holds.sql (takedown-scope-migration.test.ts),
 * so the fake and the files store refuse what the database refuses.
 */

export const SITE_PHOTO_HOLDS_TABLE = "site_photo_holds";
export const SITE_PHOTO_HOLD_OUTCOMES: readonly SitePhotoHoldOutcome[] = ["removed", "restored"];
export const SITE_PHOTO_HOLD_ACTOR_MAX = 128;

const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isHoldMediaId = (v: unknown): v is string => typeof v === "string" && LOWER_UUID.test(v);

function refuse(op: string, detail: string): never {
  throw new DbError("invalid_request", op, {}, detail);
}

function actor(op: string, value: unknown, name: string): string {
  const v = typeof value === "string" ? value.trim() : "";
  if (v.length < 1 || v.length > SITE_PHOTO_HOLD_ACTOR_MAX) refuse(op, `${name} is blank or too long.`);
  return v;
}

export function validHold(op: string, input: SitePhotoHoldInput): SitePhotoHoldInput {
  if (!(input.at instanceof Date) || !isValidInstant(input.at)) refuse(op, "at must be a valid instant.");
  if (!isHoldMediaId(input.mediaId)) refuse(op, "mediaId must be a uuid.");
  if (input.requestId !== null && !isHoldMediaId(input.requestId)) refuse(op, "requestId must be a uuid or null.");
  return { mediaId: input.mediaId, requestId: input.requestId, heldBy: actor(op, input.heldBy, "heldBy"), at: input.at };
}

export function validRelease(op: string, input: SitePhotoHoldRelease): SitePhotoHoldRelease {
  if (!(input.at instanceof Date) || !isValidInstant(input.at)) refuse(op, "at must be a valid instant.");
  if (!SITE_PHOTO_HOLD_OUTCOMES.includes(input.outcome)) refuse(op, "outcome is not one of the allowed values.");
  return { outcome: input.outcome, releasedBy: actor(op, input.releasedBy, "releasedBy"), at: input.at };
}

/** Open first, then oldest first. */
export function compareHoldRows(a: SitePhotoHoldRow, b: SitePhotoHoldRow): number {
  const ao = a.releasedAt === null ? 0 : 1;
  const bo = b.releasedAt === null ? 0 : 1;
  if (ao !== bo) return ao - bo;
  if (a.heldAt !== b.heldAt) return a.heldAt < b.heldAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The table over one in-memory list, for the test fake and the files
 * backend. `known` decides which slugs exist: a hold on any other slug is
 * `not_found`, as the database's tenant lookup is.
 */
export function inMemorySitePhotoHolds(known: (slug: string) => boolean = () => true): { table: SitePhotoHoldsTable; count(): number; clear(): void } {
  let rows: SitePhotoHoldRow[] = [];
  const table: SitePhotoHoldsTable = {
    async hold(slug, input) {
      const op = "sitePhotoHolds.hold";
      const v = validHold(op, input);
      if (!known(slug)) throw new DbError("not_found", op, {}, "No tenant with that slug.");
      if (rows.some((r) => r.slug === slug && r.mediaId === v.mediaId && r.releasedAt === null)) {
        throw new DbError("conflict", op, { constraint: "site_photo_holds_one_open" }, "This photo already has an open hold.");
      }
      const row: SitePhotoHoldRow = {
        id: randomUUID(),
        slug,
        mediaId: v.mediaId,
        requestId: v.requestId,
        heldAt: v.at.toISOString(),
        heldBy: v.heldBy,
        releasedAt: null,
        releasedBy: null,
        outcome: null,
      };
      rows.push(row);
      return row;
    },
    async release(slug, mediaId, input) {
      const v = validRelease("sitePhotoHolds.release", input);
      let out: SitePhotoHoldRow | null = null;
      rows = rows.map((r) => {
        if (r.slug !== slug || r.mediaId !== mediaId || r.releasedAt !== null) return r;
        out = { ...r, releasedAt: v.at.toISOString(), releasedBy: v.releasedBy, outcome: v.outcome };
        return out;
      });
      return out;
    },
    async openForTenant(slug) {
      return rows.filter((r) => r.slug === slug && r.releasedAt === null).sort(compareHoldRows);
    },
    async automaticSince(slug, since) {
      return rows.filter((r) => r.slug === slug && r.requestId !== null && Date.parse(r.heldAt) >= since.getTime()).length;
    },
    async listForOps() {
      return [...rows].sort(compareHoldRows);
    },
  };
  return {
    table,
    count: () => rows.length,
    clear: () => {
      rows = [];
    },
  };
}
