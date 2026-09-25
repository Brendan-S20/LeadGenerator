import { createHash, randomUUID } from "node:crypto";
import { slotsFor, type PhotoSlot } from "@/lib/photos/slots";
import { isDbError } from "@/lib/providers/db/errors";
import { isStorageError } from "@/lib/providers/storage/errors";
import { ownerAltText } from "./alt";
import { consentEvidence, grantCoversLink, grantedByFor } from "./consent";
import { isPackId, type TenantFacts } from "./link";
import { LIVE_OWNER_PHOTOS_PER_TENANT, photoLinkDigest, PHOTOS_PER_SLOT } from "./token";
import type { RefusalCase } from "./copy";
import {
  ownerMasterPath,
  OwnerStorageNotWiredError,
  type OwnerBytesStore,
  type OwnerMediaRow,
  type PhotoRequestRow,
  type PhotoTables,
} from "./tables";

/**
 * The owner photo boundary, without HTTP. ADR-0019 decisions 1 to 5; INV-1
 * amendment and INV-14 ruling 2026-09-25 (U1, U5).
 *
 * The order is the ADR's and nothing touches storage until the last step:
 *
 *   1. the link is live (`openLink`): the presented token has the minted
 *      shape, its digest names a row, the row is not done, revoked,
 *      superseded, expired or full, and the tenant's account is still the
 *      one the link was minted for. Anything else is `null`, the one dead
 *      link answer, before any body is read;
 *   2. the grant exists (`acceptPhoto` refuses `needs_consent` unless the
 *      link's grant was read back and covers it; U1: no byte is accepted
 *      before the grant row exists);
 *   3. the slot is in the pack's allowlist;
 *   4. the caps: 24 per link, 3 per slot, 60 live per tenant;
 *   5. the storage writer is wired;
 *   6. only then the body, capped while streaming by the caller;
 *   7. a same-tenant duplicate (digest of the bytes as received) returns the
 *      existing row and stores nothing;
 *   8. the writer's re-encode (magic bytes, decode ceiling, floor, strip),
 *      then the row insert, removing the object if the insert fails.
 *
 * Every call that reads or writes rows passes the slug the link's own row
 * names, so a link for tenant A can reach nothing of tenant B's.
 */

export interface UploadDeps {
  readonly tables: PhotoTables;
  readonly tenant: TenantFacts;
  /** Throws `OwnerStorageNotWiredError` when no writer is wired. */
  readonly bytes: () => OwnerBytesStore;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

export interface LiveLink {
  readonly request: PhotoRequestRow;
  readonly business: string;
  readonly slots: readonly PhotoSlot[];
  /** Every photo this link accepted, oldest first. */
  readonly photos: readonly OwnerMediaRow[];
  /** Re-consent rule 1: the link's grant exists, is unrevoked, same tenant and account, current version. */
  readonly consented: boolean;
}

const LIVE_STATES = new Set(["claimed", "active", "past_due"]);

function nowOf(deps: UploadDeps): Date {
  return (deps.now ?? (() => new Date()))();
}

/**
 * The live link a presented token opens, or null: the one answer for every
 * dead, unknown or malformed link. A full link (24 accepted) is dead too,
 * except to the I'm done tap (`allowFull`), which the full-link line asks
 * the owner to make.
 */
export async function openLink(presented: string, deps: UploadDeps, options: { allowFull?: boolean } = {}): Promise<LiveLink | null> {
  const digest = photoLinkDigest(presented);
  if (digest === null) return null;
  const request = await deps.tables.photoRequests.getByTokenSha256(digest);
  if (!request) return null;
  if (request.completedAt !== null || request.revokedAt !== null || request.supersededAt !== null) return null;
  if (Date.parse(request.expiresAt) <= nowOf(deps).getTime()) return null;
  if (!isPackId(request.pack)) return null;

  const sub = await deps.tenant.subscription(request.slug);
  if (sub.accountId !== request.accountId || !LIVE_STATES.has(sub.state)) return null;

  const photos = await deps.tables.ownerMedia.listByRequest(request.slug, request.id);
  if (photos.length >= request.maxPhotos && !options.allowFull) return null;

  const grant = request.consentGrantId ? await deps.tables.sitePhotoGrants.getById(request.slug, request.consentGrantId) : null;
  const business = (await deps.tenant.businessName(request.slug)) ?? "your business";
  return { request, business, slots: slotsFor(request.pack), photos, consented: grantCoversLink(request, grant) };
}

/**
 * The Agree tap: one new `site_photos` grant, then the link points at it.
 * A link already covered writes nothing. If the grant insert or the attach
 * fails, the error propagates and the link stays unconsented, so the next
 * photo post is refused before its body is read.
 */
export async function agree(link: LiveLink, deps: UploadDeps): Promise<LiveLink> {
  if (link.consented) return link;
  const { request } = link;
  const grant = await deps.tables.sitePhotoGrants.insert(request.slug, {
    id: (deps.newId ?? randomUUID)(),
    grantedBy: grantedByFor(request.id, request.accountId),
    grantedAt: nowOf(deps).toISOString(),
    evidence: consentEvidence(link.business),
  });
  const attached = await deps.tables.photoRequests.attachGrant(request.slug, request.id, grant.id);
  return { ...link, request: attached, consented: grantCoversLink(attached, grant) };
}

export type BodyRead =
  | { readonly kind: "file"; readonly bytes: Uint8Array; readonly clientUploadId: string | null }
  | { readonly kind: "too_big" }
  | { readonly kind: "no_file" };

export type AcceptOutcome =
  | { readonly kind: "sent"; readonly media: OwnerMediaRow; readonly slotFull: boolean }
  | { readonly kind: "duplicate"; readonly media: OwnerMediaRow }
  | { readonly kind: "refused"; readonly case: RefusalCase }
  | { readonly kind: "needs_consent" }
  | { readonly kind: "unknown_slot" }
  | { readonly kind: "unavailable" };

const REFUSAL_BY_STORAGE_KIND: Readonly<Record<string, RefusalCase>> = {
  unsupported_image: "not_a_photo",
  undecodable: "not_a_photo",
  invalid_request: "not_a_photo",
  too_large: "too_many_pixels",
  below_floor: "too_small",
};

export function slotCounts(photos: readonly OwnerMediaRow[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of photos) counts.set(p.slot, (counts.get(p.slot) ?? 0) + 1);
  return counts;
}

export async function acceptPhoto(
  link: LiveLink,
  slotId: string,
  readBody: () => Promise<BodyRead>,
  deps: UploadDeps,
): Promise<AcceptOutcome> {
  if (!link.consented) return { kind: "needs_consent" };
  const slot = link.slots.find((s) => s.id === slotId);
  if (!slot) return { kind: "unknown_slot" };

  const { request } = link;
  if (link.photos.length >= request.maxPhotos) return { kind: "refused", case: "link_full" };
  if ((slotCounts(link.photos).get(slot.id) ?? 0) >= PHOTOS_PER_SLOT) return { kind: "refused", case: "slot_full" };
  if ((await deps.tables.ownerMedia.countLive(request.slug)) >= LIVE_OWNER_PHOTOS_PER_TENANT) {
    return { kind: "refused", case: "business_full" };
  }

  let store: OwnerBytesStore;
  try {
    store = deps.bytes();
  } catch (error) {
    if (error instanceof OwnerStorageNotWiredError) return { kind: "unavailable" };
    if (isStorageError(error) && error.kind === "not_configured") return { kind: "unavailable" };
    throw error;
  }

  const body = await readBody();
  if (body.kind === "too_big") return { kind: "refused", case: "too_big_to_send" };
  if (body.kind === "no_file") return { kind: "refused", case: "no_file" };

  const contentSha256 = createHash("sha256").update(body.bytes).digest("hex");
  const existing = await deps.tables.ownerMedia.findByContentSha256(request.slug, contentSha256);
  if (existing) return { kind: "duplicate", media: existing };

  const mediaId = (deps.newId ?? randomUUID)();
  let master;
  try {
    master = await store.put({ tenantId: request.tenantId, mediaId, bytes: body.bytes });
  } catch (error) {
    if (isStorageError(error)) return { kind: "refused", case: REFUSAL_BY_STORAGE_KIND[error.kind] ?? "our_side" };
    throw error;
  }

  const expected = ownerMasterPath(request.tenantId, mediaId);
  if (master.storagePath !== expected) {
    await store.remove({ tenantId: request.tenantId, mediaId });
    return { kind: "refused", case: "our_side" };
  }

  try {
    const { inserted, media } = await deps.tables.ownerMedia.insertPending(request.slug, {
      id: mediaId,
      slot: slot.id,
      storagePath: expected,
      altText: ownerAltText(link.business, slot),
      consentGrantId: request.consentGrantId as string,
      photoRequestId: request.id,
      width: master.width,
      height: master.height,
      bytes: master.byteLength,
      contentSha256,
      clientUploadId: body.clientUploadId,
    });
    if (!inserted) {
      // A concurrent post of the same bytes won; ours is not the row's object.
      await store.remove({ tenantId: request.tenantId, mediaId });
      return { kind: "duplicate", media };
    }
    const inSlot = (slotCounts(link.photos).get(slot.id) ?? 0) + 1;
    return { kind: "sent", media, slotFull: inSlot >= PHOTOS_PER_SLOT };
  } catch (error) {
    await store.remove({ tenantId: request.tenantId, mediaId });
    if (isDbError(error) && (error.kind === "refused" || error.kind === "conflict")) {
      return { kind: "refused", case: await capCaseAfterRefusal(link, slot.id, deps) };
    }
    throw error;
  }
}

/** Which cap a database refusal was, read fresh; `our_side` when none of them. */
async function capCaseAfterRefusal(link: LiveLink, slotId: string, deps: UploadDeps): Promise<RefusalCase> {
  const photos = await deps.tables.ownerMedia.listByRequest(link.request.slug, link.request.id);
  if (photos.length >= link.request.maxPhotos) return "link_full";
  if ((slotCounts(photos).get(slotId) ?? 0) >= PHOTOS_PER_SLOT) return "slot_full";
  if ((await deps.tables.ownerMedia.countLive(link.request.slug)) >= LIVE_OWNER_PHOTOS_PER_TENANT) return "business_full";
  return "our_side";
}

export interface RequiredProgress {
  readonly required: number;
  readonly filled: number;
}

export function requiredProgress(link: Pick<LiveLink, "slots" | "photos">): RequiredProgress {
  const counts = slotCounts(link.photos);
  const required = link.slots.filter((s) => s.required);
  return { required: required.length, filled: required.filter((s) => (counts.get(s.id) ?? 0) > 0).length };
}

export type FinishOutcome = { readonly kind: "done" } | { readonly kind: "confirm"; readonly progress: RequiredProgress };

/** The I'm done tap. With required rows still empty it asks once; `confirmed` finishes anyway. */
export async function finish(link: LiveLink, confirmed: boolean, deps: UploadDeps): Promise<FinishOutcome> {
  const progress = requiredProgress(link);
  if (!confirmed && progress.filled < progress.required) return { kind: "confirm", progress };
  await deps.tables.photoRequests.markDone(link.request.slug, link.request.id, nowOf(deps).toISOString());
  return { kind: "done" };
}
