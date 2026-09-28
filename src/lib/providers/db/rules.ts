/**
 * Rules both implementations share, so the fake and postgres cannot drift on
 * them: the generation-status derivation the ops console reads, the ready-site
 * tiebreak, uuid shape, and the ops sign-in failure window. Plus mirrors of the schema's CHECK constraints
 * that the fake enforces, so a unit test fails the same way the database
 * would for the common mistakes.
 *
 * The mirrors are a subset, not a proof. ADR-0017's test posture stands: a
 * green unit test against the fake proves nothing about the real constraints,
 * triggers or foreign keys, which only the scratch-Postgres integration tests
 * and the queen's live run exercise.
 */

import { z } from "zod";
import {
  REGENERATE_DISCARD_REASONS,
  type GenerationOutput,
  type GenerationStatus,
  type RegenerateDiscard,
  type SiteRow,
  type SiteSummary,
  type StockMediaOpsRow,
  type SuppressionReason,
  type TenantStatus,
  type SubscriptionState,
} from "./types";
import type { TierId } from "../billing/tiers";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

/**
 * The served site among a tenant's rows: the lowest-version `ready` row. At
 * most one exists in steady state (ADR-0012 decision 2); if two instances
 * both flip inside the race window, the lowest version is the one both agree
 * to keep and the other supersedes itself.
 */
export function pickReady<T extends Pick<SiteRow, "status" | "version">>(sites: readonly T[]): T | null {
  let best: T | null = null;
  for (const site of sites) {
    if (site.status !== "ready") continue;
    if (best === null || site.version < best.version) best = site;
  }
  return best;
}

export function pickLatestFailure<T extends Pick<SiteRow, "status" | "version">>(sites: readonly T[]): T | null {
  let best: T | null = null;
  for (const site of sites) {
    if (site.status !== "qa_failed") continue;
    if (best === null || site.version > best.version) best = site;
  }
  return best;
}

/** See `GenerationStatus` in `types.ts` for the rule this implements. */
export function deriveGeneration(sites: readonly SiteSummary[]): {
  generation: GenerationStatus;
  readySite: SiteSummary | null;
  latestFailure: SiteSummary | null;
} {
  const readySite = pickReady(sites);
  const latestFailure = pickLatestFailure(sites);
  if (readySite) return { generation: "ready", readySite, latestFailure };
  let newest: SiteSummary | null = null;
  for (const site of sites) if (newest === null || site.version > newest.version) newest = site;
  const generation: GenerationStatus =
    newest === null ? "none" : newest.status === "generating" ? "generating" : newest.status === "qa_failed" ? "failed" : "none";
  return { generation, readySite: null, latestFailure };
}

// ------------------------------------------------ ops sign-in gate state

/**
 * INV-28 clause 4's rolling window and clause 5's retention horizon, one
 * value: failures count for 24 hours and `opsSigninFailures.deleteExpired`
 * removes them after. The sign-in path counts from `now` minus this.
 */
export const OPS_SIGNIN_FAILURE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The instant before which a failure row is expired. Shared so both implementations cut identically. */
export function opsSigninFailureHorizon(now: Date): Date {
  return new Date(now.getTime() - OPS_SIGNIN_FAILURE_WINDOW_MS);
}

export function isValidInstant(value: Date): boolean {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

// ------------------------------------------------ CHECK mirrors (fake only)

export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
export const SUPPRESSION_SOURCE_PATTERN = /^[a-z0-9][a-z0-9_.:-]{0,63}$/;

export const TENANT_STATUS_SET: ReadonlySet<TenantStatus> = new Set([
  "preview",
  "publishing",
  "live",
  "paused",
  "offboarding",
  "closed",
]);
export const SUBSCRIPTION_STATE_SET: ReadonlySet<SubscriptionState> = new Set(["none", "claimed", "active", "past_due", "canceled"]);
export const TIER_SET: ReadonlySet<TierId> = new Set(["foundation", "growth", "command"]);
export const SUPPRESSION_REASON_SET: ReadonlySet<SuppressionReason> = new Set(["unsubscribe", "hard_bounce", "complaint", "operator"]);

/** 0006's `normalized_email` CHECK, clause for clause. */
export function suppressionEmailPasses(value: string): boolean {
  return (
    value.length >= 3 &&
    value.length <= 320 &&
    value.indexOf("@") > 0 &&
    !value.endsWith("@") &&
    !/[\s\u0000-\u001f\u007f]/.test(value)
  );
}

// ------------------------------------------------------- stock (0011)

/** 0011's host prefixes and pinned values, for the fake's mirrors. */
export const PEXELS_PAGE_PREFIX = "https://www.pexels.com/";
export const PEXELS_IMAGE_PREFIX = "https://images.pexels.com/";
export const PEXELS_TERMS_URL = "https://www.pexels.com/terms-of-service/";
export const PEXELS_LICENSE_NAMES: ReadonlySet<string> = new Set(["Pexels License", "CC0 1.0"]);
/**
 * A pack id: lowercase, a letter first, then letters, digits or underscores.
 * Digits are allowed because `professional_b2b` is a real pack id; 0011's
 * original CHECK refused them, so 0016 replaces `stock_photos_pack_check`
 * with this pattern. The two must stay the same string.
 */
export const STOCK_PACK_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;
export const STOCK_SUBJECT_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const SHA256_HEX = /^[0-9a-f]{64}$/;
export const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `length(btrim(x)) > 0`, the form 0011 uses for every required text. */
export const nonBlank = (value: string | null | undefined): boolean => typeof value === "string" && value.trim().length > 0;

/** An ISO 8601 instant that parses. */
export function isInstantString(value: string | null | undefined): boolean {
  return typeof value === "string" && value.trim() !== "" && !Number.isNaN(new Date(value).getTime());
}

// ------------------------------------------------ subscriptions (0003, 0018)

const TIER_ENUM = z.enum(["foundation", "growth", "command"]);

/**
 * The `receipts` jsonb element, both variants, as both adapters read it back
 * and as both check it before appending (a row the read could not parse would
 * make the whole subscription unreadable, so it is refused at the write).
 * Unknown keys are stripped on read, so nothing but these fields travels on.
 *
 *   checkout.completed  a TEST checkout's first charge. `live` absent or null
 *                       (written before the flag existed) or false; `true` on
 *                       a TEST row is a contradiction and is refused.
 *   invoice.paid        a paid invoice: its own amount, currency, tier (null
 *                       when its price maps to none) and its own `live` flag,
 *                       which must be present (true, false or null).
 */
export const RECEIPT_ROW = z.discriminatedUnion("type", [
  z.object({
    key: z.string().min(1),
    type: z.literal("checkout.completed"),
    at: z.string(),
    tier: TIER_ENUM,
    priceUsd: z.number(),
    test: z.literal(true),
    live: z.union([z.literal(false), z.null()]).optional(),
  }),
  z.object({
    key: z.string().min(1),
    type: z.literal("invoice.paid"),
    at: z.string().refine((value) => isInstantString(value), "not an instant"),
    invoiceId: z.string().regex(/^in_[A-Za-z0-9_]{1,200}$/),
    amountPaidCents: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    currency: z.string().regex(/^[a-z]{3}$/),
    tier: TIER_ENUM.nullable(),
    live: z.boolean().nullable(),
  }),
]);

/** Why a receipt row may not be appended, or null when it may. A fixed string, never the row's content. */
export function receiptRowProblem(receipt: unknown): string | null {
  return RECEIPT_ROW.safeParse(receipt).success
    ? null
    : "The receipt row is not a test checkout row (live absent, null or false) or an invoice.paid row with every field and its own live flag.";
}

/** Why a subscription write's `live` may not be written, or null. Undefined is refused: the caller must say true, false or null. */
export function subscriptionLiveProblem(live: unknown): string | null {
  return live === null || typeof live === "boolean" ? null : "live must be true, false or null (unknown); it is never left to the column.";
}

/** 0011's `stock_photos_floors`: at least 2400 wide, at most 20000, width over height 1.3 to 2.0. */
export function stockFloorsPass(width: number, height: number): boolean {
  if (!Number.isInteger(width) || !Number.isInteger(height) || height <= 0) return false;
  const ratio = width / height;
  return width >= 2400 && width <= 20000 && ratio >= 1.3 && ratio <= 2.0;
}

/** 0011's `stock_photos_storage_under_own_id`. */
export function stockStorageUnderOwnId(id: string, storagePath: string): boolean {
  return storagePath.startsWith(`stock-photos/${id}/`);
}

/** `stockMedia.listForOps` order: slug, then media id, identical in both implementations. */
export function byOpsSlug(a: StockMediaOpsRow, b: StockMediaOpsRow): number {
  if (a.slug !== b.slug) return a.slug < b.slug ? -1 : 1;
  return a.mediaId < b.mediaId ? -1 : a.mediaId > b.mediaId ? 1 : 0;
}

/** 0011's `media_pexels_provenance` storage clause. */
export const MEDIA_STOCK_STORAGE_PATTERN = /^stock-photos\/[0-9a-f-]{36}\//;

/**
 * The review and withdrawal arguments both implementations refuse before
 * any write, with `invalid_request`: a blank name or attestation, or a time
 * that does not parse. 0011's `stock_photos_review_fields` and
 * `stock_photos_withdrawal_fields` CHECKs refuse the same rows; checking
 * first keeps the refusal a sentence and the request unsent. Returns the
 * name of the first bad field, or null.
 */
export function stockActorProblem(fields: Readonly<Record<string, string | undefined>>): string | null {
  for (const [name, value] of Object.entries(fields)) {
    if (name.endsWith("At") ? !isInstantString(value) : !nonBlank(value)) return name;
  }
  return null;
}

/** 0004's `tenants_preview_proof_no_gbp_live` CHECK. */
export function previewProofPasses(proof: unknown): boolean {
  if (proof === null || proof === undefined || typeof proof !== "object") return true;
  const p = proof as { aggregateProvenance?: unknown; reviews?: unknown };
  if (p.aggregateProvenance === "gbp_live") return false;
  if (Array.isArray(p.reviews)) {
    for (const review of p.reviews) {
      if (review && typeof review === "object" && (review as { provenance?: unknown }).provenance === "gbp_live") return false;
    }
  }
  return true;
}

// ------------------------------------------------------ owner photo links (0012)

/** 0012's `media_owner_upload_guard`: at most this many photos per slot on one link. */
export const OWNER_PHOTOS_PER_SLOT = 3;
/** 0012's `media_owner_upload_guard`: at most this many pending or approved owner photos per tenant. */
export const OWNER_PHOTOS_LIVE_PER_TENANT = 60;
/** 0012's `photo_requests_max_photos_range`. */
export const PHOTO_REQUEST_MAX_PHOTOS = 24;
/** 0012's `photo_requests_ttl_cap`, in milliseconds. */
export const PHOTO_REQUEST_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** 0012's slot clause of `media_owner_upload_record`. */
export const OWNER_SLOT_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
/** 0012's client upload id clause. */
export const CLIENT_UPLOAD_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

/** 0012's `photo_requests_ttl_cap`: expiry after creation and at most 14 days after it. */
export function photoRequestTtlPasses(createdAt: string, expiresAt: string): boolean {
  const created = new Date(createdAt).getTime();
  const expires = new Date(expiresAt).getTime();
  return !Number.isNaN(created) && !Number.isNaN(expires) && expires > created && expires <= created + PHOTO_REQUEST_TTL_MS;
}

/**
 * 0012's `media_owner_upload_record`, the clauses a caller controls (the
 * review status, `exif_stripped` and the provenance nulls are the method's).
 * The storage path is exactly the tenant's and the row's own.
 */
export function ownerUploadRecordPasses(tenantId: string, input: {
  readonly id: string;
  readonly slot: string;
  readonly storagePath: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly contentSha256: string;
  readonly clientUploadId: string | null;
}): boolean {
  const { width, height, bytes } = input;
  return (
    OWNER_SLOT_PATTERN.test(input.slot) &&
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    Number.isInteger(bytes) &&
    width > 0 &&
    height > 0 &&
    Math.min(width, height) >= 720 &&
    Math.max(width, height) <= 2560 &&
    bytes > 0 &&
    SHA256_HEX.test(input.contentSha256) &&
    (input.clientUploadId === null || CLIENT_UPLOAD_ID_PATTERN.test(input.clientUploadId)) &&
    input.storagePath === `owner-photos/${tenantId}/${input.id}/master.jpg`
  );
}

// --------------------------------------------------- the promote (0013)

const isObject = (value: unknown): boolean => typeof value === "object" && value !== null && !Array.isArray(value);
/** 0013's own ISO 8601 guard: Postgres alone would also read 'now', 'yesterday' and 'epoch'. */
const ISO_PREFIX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/**
 * 0013's `promote_site` payload checks (its 22023 refusals), as they surface
 * through `generationColumns(output)` and the page mapping: the fake refuses
 * what the function refuses, before anything changes. Returns a fixed
 * description, never a value.
 */
export function promoteOutputProblem(output: GenerationOutput): string | null {
  if (!isObject(output.planJson)) return "planJson must be an object.";
  if (output.theme !== undefined && !isObject(output.theme)) return "theme must be an object.";
  if (typeof output.channel !== "string" || output.channel.length === 0) return "channel must be a non-empty string.";
  if (typeof output.costUsd !== "number" || !Number.isFinite(output.costUsd) || output.costUsd < 0) return "costUsd must be a number at least 0.";
  if (typeof output.ms !== "number" || !Number.isFinite(output.ms) || Math.round(output.ms) < 0) return "ms must be a number at least 0.";
  for (const at of [output.startedAt, output.finishedAt]) {
    if (typeof at !== "string" || !ISO_PREFIX.test(at) || Number.isNaN(new Date(at).getTime())) return "startedAt and finishedAt must be ISO 8601.";
  }
  if (!isObject(output.qaReport)) return "qaReport must be an object.";
  if (!Array.isArray(output.pages) || output.pages.length === 0) return "at least one page is required.";
  for (const page of output.pages) {
    if (typeof page.path !== "string" || !page.path.startsWith("/")) return "a page path starts with /.";
    if (typeof page.title !== "string") return "a page title must be a string.";
    if (page.sections === null || page.sections === undefined) return "a page's sections must not be null.";
    if (page.meta !== undefined && !isObject(page.meta)) return "a page's meta must be an object.";
    if (typeof page.renderedHtml !== "string" || page.renderedHtml.length === 0) return "a page's rendered HTML must not be empty.";
  }
  if (new Set(output.pages.map((p) => p.path)).size !== output.pages.length) return "page paths are unique per site.";
  return null;
}

/** JSON with object keys sorted at every depth: jsonb does not keep key order, so equality is compared on this. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    isObject(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v,
  );
}

/** The longest `detail` a discard carries: one operator-facing line, never a page. */
export const REGENERATE_DISCARD_DETAIL_MAX = 500;

/**
 * `recordRegenerateDiscard`'s refusals (ADR-0023 decision 4), shared so the
 * fake and postgres refuse the same discards with the same code (22023)
 * before anything is written. Returns a fixed description, never a value.
 */
export function regenerateDiscardProblem(discard: RegenerateDiscard): string | null {
  if (!(REGENERATE_DISCARD_REASONS as readonly string[]).includes(discard.reason)) return "reason must be one of REGENERATE_DISCARD_REASONS.";
  if (discard.detail !== undefined) {
    if (typeof discard.detail !== "string" || discard.detail.trim() === "") return "detail, when given, is a non-empty string.";
    if (discard.detail.length > REGENERATE_DISCARD_DETAIL_MAX || /[\r\n]/.test(discard.detail)) return "detail is one line of at most 500 characters.";
  }
  if (typeof discard.costUsd !== "number" || !Number.isFinite(discard.costUsd) || discard.costUsd < 0) return "costUsd must be a number at least 0.";
  if (typeof discard.ms !== "number" || !Number.isFinite(discard.ms) || Math.round(discard.ms) < 0) return "ms must be a number at least 0.";
  for (const at of [discard.startedAt, discard.finishedAt]) {
    if (typeof at !== "string" || !ISO_PREFIX.test(at) || Number.isNaN(new Date(at).getTime())) return "startedAt and finishedAt must be ISO 8601.";
  }
  if (discard.qaReport !== undefined && !isObject(discard.qaReport)) return "qaReport, when given, must be an object.";
  if (discard.planJson !== undefined && !isObject(discard.planJson)) return "planJson, when given, must be an object.";
  return null;
}

/** The `last_error` a discard row carries: the reason first, so `regenerateDiscardReasonOf` can read it back. */
export function regenerateDiscardError(discard: RegenerateDiscard): string {
  return discard.detail === undefined ? discard.reason : `${discard.reason}: ${discard.detail.trim()}`;
}
