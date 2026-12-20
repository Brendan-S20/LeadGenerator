/**
 * The live database adapter: PostgREST through supabase-js, service role.
 * ADR-0005, ADR-0017. Implements `Db` from `./types`.
 *
 * Not exercised against a live project by its author: no service-role key
 * was present when this was written (sprint 2026-09-23-l), so every request
 * shape here is proven only against a scripted `fetch` in `postgres.test.ts`.
 * The first real call is the queen's live verification. The stock tables
 * (0011, sprint 2026-09-25-q wave 2b) are proven twice before live: request
 * shapes in `stock-postgres.test.ts`, and the real PostgREST and schema in
 * `stock.pg.test.ts` on scratch Postgres. The owner photo tables (0012,
 * sprint 2026-09-25-r) live in `photos-postgres.ts`, proven the same two ways.
 *
 * Every row that comes back is parsed with zod before it is mapped. A
 * database response is external input, and a column renamed by a later
 * migration should fail loudly here as `malformed_response`, not surface as
 * `undefined` three layers up. Timestamps are normalized to
 * `toISOString()` form so rows compare equal with the fake's.
 *
 * Tenant isolation (ADR-0017): every tenant-scoped query filters on the
 * tenant resolved from the caller's slug, including the writes that are
 * addressed by a row id (`completeGeneration`, `failGeneration`), which also
 * filter on `tenant_id` so a site id from another tenant matches nothing.
 * `opsSigninFailures` is not tenant scoped (INV-28 clause 5, see types.ts).
 */

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { normalizeEmail } from "../outbound/normalize";
import { createDbClient, type DbClient, type DbClientOptions } from "./client";
import { PURGE_UNCLAIMED_PREVIEWS_RPC, previewPurgeArgs, previewPurgeRowsFrom } from "./preview-purge";
import { PURGE_ALLOWLISTED_FIXTURES_RPC, fixturePurgeArgs, fixturePurgeRowsFrom } from "./fixture-purge";
import { withdrawReasonColumn } from "./stock-withdraw-reason";
import { DbError, fromPostgrest, type UpstreamError } from "./errors";
import { defaultDbLogger, type DbLogger } from "./log";
import { postgresPhotoTables, type PgHelpers } from "./photos-postgres";
import { postgresFactConfirmTables } from "./fact-confirm-postgres";
import { postgresSiteLeads } from "./site-leads-postgres";
import { postgresChangeRequests } from "./change-requests-postgres";
import { postgresFactEdits } from "./fact-edits-postgres";
import { postgresSiteOffers } from "./site-offers-postgres";
import { postgresOwnerGallery } from "./owner-gallery-postgres";
import { postgresReviewCustomers } from "./review-customers-postgres";
import { postgresCommandService } from "./command-service-postgres";
import { postgresTakedownRequests } from "./takedown-requests-postgres";
import { postgresSitePhotoHolds } from "./site-photo-holds-postgres";
import { postgresTenantDomains } from "./tenant-domains-postgres";
import { postgresPublishing } from "./publishing-postgres";
import { postgresTermsAcceptances } from "./terms-acceptances-postgres";
import {
  CALENDAR_DATE,
  byOpsSlug,
  canonicalJson,
  deriveGeneration,
  isInstantString,
  isUuid,
  isValidInstant,
  opsSigninFailureHorizon,
  pickLatestFailure,
  pickReady,
  promoteOutputProblem,
  RECEIPT_ROW,
  receiptRowProblem,
  regenerateDiscardError,
  regenerateDiscardProblem,
  SHA256_HEX,
  stockActorProblem,
  subscriptionLiveProblem,
} from "./rules";
import {
  CUSTOMER_SUBSCRIPTION_STATES,
  OWNED_SLUGS_LIMIT,
  PROMOTE_FAILURE_CHANNEL,
  REGENERATE_DISCARD_CHANNEL,
  FACT_DRAFT_CHANNEL,
  STOCK_MEDIA_SLOT,
  type AccountRow,
  type Db,
  type GenerationFailure,
  type GenerationOutput,
  type GenerationStart,
  type InterestRow,
  type ReceiptRow,
  type RetentionPurgeCounts,
  type RegenerateDiscard,
  type ServedSiteRow,
  type SitePageInput,
  type SitePromoteResult,
  type SiteRow,
  type SiteSummary,
  type StockMediaInsert,
  type StockMediaOpsRow,
  type StockMediaRow,
  type StockPhotoInsert,
  type StockPhotoRow,
  type StockPhotoStatus,
  type StoredSiteRow,
  type SubscriptionFields,
  type SubscriptionRow,
  type TenantLifecyclePatch,
  type TenantOpsRow,
  type TenantPreviewPatch,
  type TenantRow,
  type TradeIntakeRow,
  SuppressionReason,
} from "./types";

/** The Phase 1 table 0007 creates for landing-page interest (platform-engineer). */
export const INTEREST_TABLE = "interest_submissions";

/** The /start form's table, created by 0028 (ADR-0032). */
export const TRADE_INTAKE_TABLE = "trade_intake_requests";

/** INV-28 clause 5's gate-state table, created by 0009 (platform-engineer). */
export const OPS_SIGNIN_FAILURES_TABLE = "ops_signin_failures";

/** The reviewed stock library, created by 0011 (platform-engineer). */
export const STOCK_PHOTOS_TABLE = "stock_photos";

/** The record of used sign-in links, created by 0015 (platform-engineer). */
export const MAGIC_LINK_USES_TABLE = "magic_link_uses";

const MagicLinkUseRaw = z.object({ token_hash: z.string() });

/** PostgREST's default `max-rows` on Supabase. Lists page at this size. */
const PAGE = 1000;
/** Ids per `in.(...)` filter, which rides in the URL. */
const ID_CHUNK = 100;
const CAS_ATTEMPTS = 5;
const VERSION_ATTEMPTS = 3;

export interface PostgresDbOptions extends DbClientOptions {
  /** Injected in tests; built from the env otherwise. */
  client?: DbClient;
  now?: () => Date;
}

// --------------------------------------------------------------- row shapes

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const iso = (s: string) => new Date(s).toISOString();
const isoOrNull = (s: string | null) => (s === null ? null : iso(s));

const TENANT_COLS =
  "id, org_id, slug, status, business_name, city, vertical, preview_facts, preview_proof, presentation_seed, " +
  "preview_sent_at, replied_at, purge_after, lead_id, owner_email, owner_name, custom_domain, created_at, published_at, closed_at";

const TenantRaw = z.object({
  id: z.string(),
  org_id: z.string(),
  slug: z.string(),
  status: z.enum(["preview", "publishing", "live", "paused", "offboarding", "closed"]),
  business_name: z.string().nullable(),
  city: z.string().nullable(),
  vertical: z.string().nullable(),
  preview_facts: z.unknown(),
  preview_proof: z.unknown(),
  presentation_seed: z.string().nullable(),
  preview_sent_at: Timestamp.nullable(),
  replied_at: Timestamp.nullable(),
  purge_after: Timestamp,
  lead_id: z.string().nullable(),
  owner_email: z.string().nullable(),
  owner_name: z.string().nullable(),
  custom_domain: z.string().nullable(),
  created_at: Timestamp,
  published_at: Timestamp.nullable(),
  closed_at: Timestamp.nullable(),
});

function toTenant(raw: z.infer<typeof TenantRaw>): TenantRow {
  return {
    id: raw.id,
    orgId: raw.org_id,
    slug: raw.slug,
    status: raw.status,
    businessName: raw.business_name,
    city: raw.city,
    vertical: raw.vertical,
    previewFacts: raw.preview_facts ?? null,
    previewProof: raw.preview_proof ?? null,
    presentationSeed: raw.presentation_seed,
    previewSentAt: isoOrNull(raw.preview_sent_at),
    repliedAt: isoOrNull(raw.replied_at),
    purgeAfter: iso(raw.purge_after),
    leadId: raw.lead_id,
    ownerEmail: raw.owner_email,
    ownerName: raw.owner_name,
    customDomain: raw.custom_domain,
    createdAt: iso(raw.created_at),
    publishedAt: isoOrNull(raw.published_at),
    closedAt: isoOrNull(raw.closed_at),
  };
}

const SITE_COLS =
  "id, tenant_id, version, status, channel, gen_cost_usd, gen_ms, started_at, finished_at, qa_report, last_error, created_at";

const SiteRaw = z.object({
  id: z.string(),
  tenant_id: z.string(),
  version: z.number().int(),
  status: z.enum(["generating", "qa_failed", "ready", "published", "superseded"]),
  channel: z.string().nullable(),
  // PostgREST renders numeric as a JSON number; a string is tolerated.
  gen_cost_usd: z.union([z.number(), z.string()]).nullable(),
  gen_ms: z.number().int().nullable(),
  started_at: Timestamp.nullable(),
  finished_at: Timestamp.nullable(),
  qa_report: z.unknown(),
  last_error: z.string().nullable(),
  created_at: Timestamp,
});

function toSite(raw: z.infer<typeof SiteRaw>, slug: string): SiteRow {
  const cost = raw.gen_cost_usd === null ? null : Number(raw.gen_cost_usd);
  return {
    id: raw.id,
    tenantId: raw.tenant_id,
    slug,
    version: raw.version,
    status: raw.status,
    channel: raw.channel,
    costUsd: cost !== null && Number.isFinite(cost) ? cost : null,
    ms: raw.gen_ms,
    startedAt: isoOrNull(raw.started_at),
    finishedAt: isoOrNull(raw.finished_at),
    qaReport: raw.qa_report ?? null,
    lastError: raw.last_error,
    createdAt: iso(raw.created_at),
  };
}

const PageRaw = z.object({
  path: z.string(),
  title: z.string(),
  meta: z.unknown(),
  sections: z.unknown(),
  rendered_html: z.string().nullable(),
});

const ReadySiteRaw = SiteRaw.extend({ site_pages: z.array(PageRaw) });
const ServedSiteRaw = ReadySiteRaw.extend({ plan_json: z.unknown() });

/** The function 0013 creates; called as one RPC, never as separate writes. */
export const PROMOTE_SITE_RPC = "promote_site";
export { PURGE_UNCLAIMED_PREVIEWS_RPC };

/** 0013's refusal codes. NL409 and 23505 are a lost compare-and-set; 40P01 rolled back whole and may be retried. */
const PROMOTE_STALE_CODES: ReadonlySet<string> = new Set(["NL409", "23505"]);
const PROMOTE_ATTEMPTS = 3;

function storedPages(pages: z.infer<typeof PageRaw>[]): StoredSiteRow["pages"] {
  return pages
    .map((page) => ({
      path: page.path,
      title: page.title,
      meta: page.meta ?? {},
      sections: page.sections ?? null,
      renderedHtml: page.rendered_html,
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** 0013's `p_pages`: exactly its five keys. */
function promotePages(pages: readonly SitePageInput[]): Record<string, unknown>[] {
  return pages.map((page) => ({
    path: page.path,
    title: page.title,
    meta: page.meta ?? {},
    sections: page.sections,
    rendered_html: page.renderedHtml,
  }));
}

const OpsSiteRaw = SiteRaw.extend({ site_pages: z.array(z.object({ count: z.number().int() })) });
const TenantOpsRaw = TenantRaw.extend({ sites: z.array(OpsSiteRaw) });

/** One `receipts` element, either variant, read strictly (`./rules`, shared with the fake and the write check). */
const Receipt = RECEIPT_ROW;

/**
 * `live` is 0018's column. Reading it needs 0018 applied: against a database
 * without the column every subscription read fails (PostgREST 42703), by
 * design, rather than reading a flag that does not exist as null.
 */
const SUB_COLS =
  "tenant_id, state, owner_email, account_id, claimed_at, tier, started_at, billing_anchor_day, current_period_end, " +
  "canceled_at, published_at, active_session_id, live, processed_event_keys, receipts, updated_at";

const SubRaw = z.object({
  tenant_id: z.string(),
  state: z.enum(["none", "claimed", "active", "past_due", "canceled"]),
  owner_email: z.string().nullable(),
  account_id: z.string().nullable(),
  claimed_at: Timestamp.nullable(),
  tier: z.enum(["foundation", "growth", "command"]).nullable(),
  started_at: Timestamp.nullable(),
  billing_anchor_day: z.number().int().nullable(),
  current_period_end: Timestamp.nullable(),
  canceled_at: Timestamp.nullable(),
  published_at: Timestamp.nullable(),
  active_session_id: z.string().nullable(),
  live: z.boolean().nullable(),
  processed_event_keys: z.array(z.string()),
  receipts: z.array(Receipt),
  updated_at: Timestamp,
});
const SubWithSlugRaw = SubRaw.extend({ tenants: z.object({ slug: z.string() }) });

/** Issue #38's same-business read: the states that hold a plan, and the tenant's own place id. */
const PLAN_HELD = ["active", "past_due"] as const;
const TenantPlaceRow = z.object({ id: z.string(), place_id: z.string().nullable() });
const TenantIdRow = z.object({ tenant_id: z.string() });
/** Tenants read per shared place id. One business with more slugs than this is a case for a person. */
const PLACE_TWIN_LIMIT = 50;
const OwnedSlugRow = z.object({ tenants: z.object({ slug: z.string() }) });

function toSubscription(raw: z.infer<typeof SubRaw>, slug: string): SubscriptionRow {
  return {
    tenantId: raw.tenant_id,
    slug,
    state: raw.state,
    ownerEmail: raw.owner_email,
    accountId: raw.account_id,
    claimedAt: isoOrNull(raw.claimed_at),
    tier: raw.tier,
    startedAt: isoOrNull(raw.started_at),
    billingAnchorDay: raw.billing_anchor_day,
    currentPeriodEnd: isoOrNull(raw.current_period_end),
    canceledAt: isoOrNull(raw.canceled_at),
    publishedAt: isoOrNull(raw.published_at),
    activeSessionId: raw.active_session_id,
    live: raw.live,
    processedEventKeys: raw.processed_event_keys,
    receipts: raw.receipts satisfies ReceiptRow[],
    updatedAt: iso(raw.updated_at),
  };
}

function subscriptionColumns(fields: SubscriptionFields): Record<string, unknown> {
  return {
    state: fields.state,
    owner_email: fields.ownerEmail,
    account_id: fields.accountId,
    claimed_at: fields.claimedAt,
    tier: fields.tier,
    started_at: fields.startedAt,
    billing_anchor_day: fields.billingAnchorDay,
    current_period_end: fields.currentPeriodEnd,
    canceled_at: fields.canceledAt,
    published_at: fields.publishedAt,
    active_session_id: fields.activeSessionId,
    live: fields.live,
  };
}

const ACCOUNT_COLS = "id, email, created_at";
const AccountRaw = z.object({ id: z.string(), email: z.string(), created_at: Timestamp });
const toAccount = (raw: z.infer<typeof AccountRaw>): AccountRow => ({ id: raw.id, email: raw.email, createdAt: iso(raw.created_at) });

const SESSION_COLS = "id, account_id, email, tenant_slug, created_at, expires_at";
const SessionRaw = z.object({
  id: z.string(),
  account_id: z.string(),
  email: z.string(),
  tenant_slug: z.string(),
  created_at: Timestamp,
  expires_at: Timestamp,
});

/** `state` is 0030's. The code reads and writes it, so 0030 is applied before this ships. */
const INTEREST_COLS = "id, business_name, email, city, state, submitted_at";
const InterestRaw = z.object({
  id: z.string(),
  business_name: z.string(),
  email: z.string(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  submitted_at: Timestamp,
});
const toInterest = (raw: z.infer<typeof InterestRaw>): InterestRow => ({
  id: raw.id,
  businessName: raw.business_name,
  email: raw.email,
  city: raw.city,
  state: raw.state,
  submittedAt: iso(raw.submitted_at),
});

/**
 * 0028's columns plus 0030's `state`. `trade-intake-migration.test.ts` and
 * `business-state-migration.test.ts` check this list against the migrations.
 */
export const TRADE_INTAKE_COLUMNS = [
  "id",
  "business_name",
  "trade",
  "website",
  "owner_name",
  "email",
  "phone",
  "accepts_texts",
  "city",
  "state",
  "towns",
  "services",
  "hours",
  "emergency",
  "license",
  "street",
  "notes",
  "consent_email",
  "submitted_at",
  "is_test",
] as const;
const TRADE_INTAKE_COLS = TRADE_INTAKE_COLUMNS.join(", ");
/**
 * Everything but 0069's `is_test`. An insert reads its row back with this
 * list, so /start keeps storing requests before 0069 is applied; only a
 * request marked as a test writes the column.
 */
const TRADE_INTAKE_INSERT_COLS = TRADE_INTAKE_COLUMNS.filter((c) => c !== "is_test").join(", ");
const TradeIntakeRaw = z.object({
  id: z.string(),
  business_name: z.string(),
  trade: z.string(),
  website: z.string().nullable(),
  owner_name: z.string(),
  email: z.string(),
  phone: z.string(),
  accepts_texts: z.boolean(),
  city: z.string(),
  state: z.string().nullable(),
  towns: z.array(z.string()),
  services: z.array(z.string()),
  hours: z.string().nullable(),
  emergency: z.enum(["yes", "no"]).nullable(),
  license: z.string().nullable(),
  street: z.string().nullable(),
  notes: z.string().nullable(),
  consent_email: z.boolean(),
  submitted_at: Timestamp,
  is_test: z.boolean().optional(),
});
const toTradeIntake = (raw: z.infer<typeof TradeIntakeRaw>): TradeIntakeRow => ({
  id: raw.id,
  businessName: raw.business_name,
  trade: raw.trade,
  website: raw.website,
  ownerName: raw.owner_name,
  email: raw.email,
  phone: raw.phone,
  acceptsTexts: raw.accepts_texts,
  city: raw.city,
  state: raw.state,
  towns: raw.towns,
  services: raw.services,
  hours: raw.hours,
  emergency: raw.emergency,
  license: raw.license,
  street: raw.street,
  notes: raw.notes,
  consentEmail: raw.consent_email,
  submittedAt: iso(raw.submitted_at),
  ...(raw.is_test === undefined ? {} : { isTest: raw.is_test }),
});

const IdRow = z.object({ id: z.string() });
const SuppressionReasonRow = z.object({ normalized_email: z.string(), reason: z.enum(["unsubscribe", "hard_bounce", "complaint", "operator"]) });
const PlanOnly = z.object({ plan_json: z.unknown() });

// ---- request retention (issue #39, 0034)

const IdEmailRow = z.object({ id: z.string(), email: z.string() });
const OwnerEmailRow = z.object({ owner_email: z.string().nullable() });

/** A uuid no row ever holds: `canDelete`'s delete matches nothing. */
const NO_ROW_ID = "00000000-0000-0000-0000-000000000000";

/** Ids or emails per `in (...)` filter, so a URL stays short. */
const IN_CHUNK = 100;

function chunksOf<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// ---- stock (0011)

const CalendarDate = z.string().regex(CALENDAR_DATE);

const STOCK_PHOTO_COLS =
  "id, provider, provider_photo_id, pack, subject_id, kind, alt_text, content_type, width, height, provider_page_url, " +
  "photographer_name, photographer_url, license_name, terms_url, terms_version, terms_read_on, retrieved_at, source_url, " +
  "source_sha256, storage_path, status, reviewed_at, reviewed_by, review_attestation, withdrawn_at, withdrawn_by, withdraw_reason, created_at";

const StockPhotoRaw = z.object({
  id: z.string(),
  // 0011's CHECK holds pexels only; `fake` is the in-memory table's alone.
  provider: z.literal("pexels"),
  provider_photo_id: z.string(),
  pack: z.string(),
  subject_id: z.string(),
  kind: z.literal("atmosphere"),
  alt_text: z.string(),
  content_type: z.enum(["image/jpeg", "image/png", "image/webp"]),
  width: z.number().int(),
  height: z.number().int(),
  provider_page_url: z.string(),
  photographer_name: z.string(),
  photographer_url: z.string(),
  license_name: z.string(),
  terms_url: z.string(),
  terms_version: z.string(),
  terms_read_on: CalendarDate,
  retrieved_at: Timestamp,
  source_url: z.string(),
  source_sha256: z.string(),
  storage_path: z.string(),
  status: z.enum(["pending", "approved", "rejected", "withdrawn"]),
  reviewed_at: Timestamp.nullable(),
  reviewed_by: z.string().nullable(),
  review_attestation: z.string().nullable(),
  withdrawn_at: Timestamp.nullable(),
  withdrawn_by: z.string().nullable(),
  withdraw_reason: z.enum(["broke_photo_rules", "rights_request", "source_removed"]).nullable(),
  created_at: Timestamp,
});

function toStockPhoto(raw: z.infer<typeof StockPhotoRaw>): StockPhotoRow {
  return {
    id: raw.id,
    provider: raw.provider,
    providerPhotoId: raw.provider_photo_id,
    pack: raw.pack,
    subjectId: raw.subject_id,
    kind: raw.kind,
    altText: raw.alt_text,
    contentType: raw.content_type,
    width: raw.width,
    height: raw.height,
    providerPageUrl: raw.provider_page_url,
    photographerName: raw.photographer_name,
    photographerUrl: raw.photographer_url,
    licenseName: raw.license_name,
    termsUrl: raw.terms_url,
    termsVersion: raw.terms_version,
    termsReadOn: raw.terms_read_on,
    retrievedAt: iso(raw.retrieved_at),
    sourceUrl: raw.source_url,
    sourceSha256: raw.source_sha256,
    storagePath: raw.storage_path,
    status: raw.status,
    reviewedAt: isoOrNull(raw.reviewed_at),
    reviewedBy: raw.reviewed_by,
    reviewAttestation: raw.review_attestation,
    withdrawnAt: isoOrNull(raw.withdrawn_at),
    withdrawnBy: raw.withdrawn_by,
    withdrawReason: raw.withdraw_reason,
    createdAt: iso(raw.created_at),
  };
}

/** Every insertable column. No status and no review field: 0011's trigger makes every row pending. */
function stockPhotoColumns(input: StockPhotoInsert): Record<string, unknown> {
  return {
    id: input.id,
    provider: input.provider,
    provider_photo_id: input.providerPhotoId,
    pack: input.pack,
    subject_id: input.subjectId,
    kind: input.kind,
    alt_text: input.altText,
    content_type: input.contentType,
    width: input.width,
    height: input.height,
    provider_page_url: input.providerPageUrl,
    photographer_name: input.photographerName,
    photographer_url: input.photographerUrl,
    license_name: input.licenseName,
    terms_url: input.termsUrl,
    terms_version: input.termsVersion,
    terms_read_on: input.termsReadOn,
    retrieved_at: input.retrievedAt,
    source_url: input.sourceUrl,
    source_sha256: input.sourceSha256,
    storage_path: input.storagePath,
  };
}

const STOCK_MEDIA_COLS =
  "id, tenant_id, storage_path, alt_text, license, attribution, slot, stock_photo_id, provider_photo_id, provider_page_url, " +
  "photographer_name, photographer_url, license_name, terms_url, terms_version, terms_read_on, retrieved_at, source_url, " +
  "source_sha256, review_status, reviewed_at, reviewed_by, created_at";

// Nullable in the schema; `media_pexels_provenance` makes every one of these
// non-null on a pexels row, so a null here is a malformed response.
const StockMediaRaw = z.object({
  id: z.string(),
  tenant_id: z.string(),
  storage_path: z.string(),
  alt_text: z.string(),
  license: z.literal("pexels"),
  attribution: z.string().nullable(),
  slot: z.literal(STOCK_MEDIA_SLOT),
  stock_photo_id: z.string(),
  provider_photo_id: z.string(),
  provider_page_url: z.string(),
  photographer_name: z.string(),
  photographer_url: z.string(),
  license_name: z.string(),
  terms_url: z.string(),
  terms_version: z.string(),
  terms_read_on: CalendarDate,
  retrieved_at: Timestamp,
  source_url: z.string(),
  source_sha256: z.string(),
  review_status: z.enum(["approved", "withdrawn"]),
  reviewed_at: Timestamp,
  reviewed_by: z.string(),
  created_at: Timestamp,
});
const StockMediaWithSlugRaw = StockMediaRaw.extend({ tenants: z.object({ slug: z.string() }) });

function toStockMedia(raw: z.infer<typeof StockMediaRaw>, slug: string): StockMediaRow {
  return {
    id: raw.id,
    tenantId: raw.tenant_id,
    slug,
    license: raw.license,
    slot: raw.slot,
    stockPhotoId: raw.stock_photo_id,
    storagePath: raw.storage_path,
    altText: raw.alt_text,
    attribution: raw.attribution,
    providerPhotoId: raw.provider_photo_id,
    providerPageUrl: raw.provider_page_url,
    photographerName: raw.photographer_name,
    photographerUrl: raw.photographer_url,
    licenseName: raw.license_name,
    termsUrl: raw.terms_url,
    termsVersion: raw.terms_version,
    termsReadOn: raw.terms_read_on,
    retrievedAt: iso(raw.retrieved_at),
    sourceUrl: raw.source_url,
    sourceSha256: raw.source_sha256,
    reviewStatus: raw.review_status,
    reviewedAt: iso(raw.reviewed_at),
    reviewedBy: raw.reviewed_by,
    createdAt: iso(raw.created_at),
  };
}

const StockMediaOpsRaw = z.object({
  id: z.string(),
  review_status: z.enum(["approved", "withdrawn"]),
  tenants: z.object({ slug: z.string() }),
});

/** Only defined keys, renamed. `undefined` leaves a column alone; `null` clears it. */
function patchColumns(patch: object, names: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    const column = names[key];
    if (column && value !== undefined) out[column] = value;
  }
  return out;
}

const PREVIEW_COLUMNS: Record<keyof TenantPreviewPatch, string> = {
  businessName: "business_name",
  city: "city",
  vertical: "vertical",
  previewFacts: "preview_facts",
  previewProof: "preview_proof",
  presentationSeed: "presentation_seed",
  previewSentAt: "preview_sent_at",
  repliedAt: "replied_at",
};

const LIFECYCLE_COLUMNS: Record<keyof TenantLifecyclePatch, string> = {
  status: "status",
  ownerEmail: "owner_email",
  ownerName: "owner_name",
  publishedAt: "published_at",
  closedAt: "closed_at",
  purgeAfter: "purge_after",
};

// ------------------------------------------------------------ the adapter

interface Result {
  data: unknown;
  error: UpstreamError | null;
  status: number;
  count?: number | null;
}

/**
 * The helpers each adapter built here shares (`PgHelpers`), by the `Db` they
 * belong to. For a table that `Db` does not list (issue #41's index approval,
 * whose `types.ts` change waits on the open PRs that own that file), the app
 * store asks for the helpers of the `Db` it already holds and builds the
 * table on the same client. Null for any other `Db` (the fake, a test stub),
 * which a caller treats as "unavailable".
 */
const helpersByDb = new WeakMap<Db, PgHelpers>();

export function pgHelpersOf(db: Db): PgHelpers | null {
  return helpersByDb.get(db) ?? null;
}

export function postgresDb(options: PostgresDbOptions = {}): Db {
  const client = options.client ?? createDbClient(options);
  const log: DbLogger = options.logger ?? defaultDbLogger;
  const now = options.now ?? (() => new Date());

  /** Times and logs one interface operation; every failure leaves as a `DbError`. */
  async function run<T>(op: string, fn: () => Promise<T>): Promise<T> {
    const started = Date.now();
    try {
      const value = await fn();
      log({ event: "db.ok", op, ms: Date.now() - started });
      return value;
    } catch (raw) {
      const error = raw instanceof DbError ? raw : new DbError("malformed_response", op, {}, "unexpected adapter failure");
      log({
        event: "db.error",
        op,
        ms: Date.now() - started,
        errorKind: error.kind,
        ...(error.status !== null ? { status: error.status } : {}),
        ...(error.code !== null ? { code: error.code } : {}),
      });
      throw error;
    }
  }

  async function exec(op: string, query: PromiseLike<Result>): Promise<Result> {
    const result = await query;
    if (result.error) throw fromPostgrest(op, result.error, result.status);
    return result;
  }

  function parse<T>(op: string, schema: z.ZodType<T>, value: unknown): T {
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    // Paths only (column names and indexes). Zod's own messages can quote
    // the received value, which may be a row value.
    const path = parsed.error.issues[0]?.path.join(".") || "(root)";
    throw new DbError("malformed_response", op, {}, `Unexpected shape at ${path}.`);
  }

  async function rows<T>(op: string, schema: z.ZodType<T>, query: PromiseLike<Result>): Promise<T[]> {
    const { data } = await exec(op, query);
    return parse(op, z.array(schema), data ?? []);
  }

  async function one<T>(op: string, schema: z.ZodType<T>, query: PromiseLike<Result>): Promise<T | null> {
    const { data } = await exec(op, query);
    return data === null || data === undefined ? null : parse(op, schema, data);
  }

  /** Reads every page of a list query built fresh per page. */
  async function pageAll<T>(op: string, schema: z.ZodType<T>, build: (from: number, to: number) => PromiseLike<Result>): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; ; from += PAGE) {
      const page = await rows(op, schema, build(from, from + PAGE - 1));
      out.push(...page);
      if (page.length < PAGE) return out;
    }
  }

  /** Issue #39: false when Postgres refuses DELETE on `table` (42501). Deletes nothing. */
  async function canDeleteFrom(op: string, table: string): Promise<boolean> {
    try {
      await exec(op, client.from(table).delete().eq("id", NO_ROW_ID));
      return true;
    } catch (error) {
      if (error instanceof DbError && error.kind === "refused") return false;
      throw error;
    }
  }

  /** Issue #39: `RetentionPurgeCounts` in types.ts. Emails are compared, never logged or returned. */
  async function purgeRequestsBefore(op: string, table: string, cutoff: string): Promise<RetentionPurgeCounts> {
    if (!isInstantString(cutoff)) throw new DbError("invalid_request", op, {}, "The cutoff is not a time.");
    const expired = await pageAll(op, IdEmailRow, (from, to) =>
      client.from(table).select("id, email").lt("submitted_at", cutoff).order("id", { ascending: true }).range(from, to),
    );
    const emails = [...new Set(expired.map((r) => normalizeEmail(r.email)).filter((e) => e !== ""))];
    const customers = new Set<string>();
    for (const chunk of chunksOf(emails, IN_CHUNK)) {
      const subs = await rows(
        op,
        OwnerEmailRow,
        client.from("subscriptions").select("owner_email").in("owner_email", chunk).in("state", [...CUSTOMER_SUBSCRIPTION_STATES]),
      );
      for (const s of subs) if (s.owner_email !== null) customers.add(normalizeEmail(s.owner_email));
    }
    const doomed = expired.filter((r) => !customers.has(normalizeEmail(r.email))).map((r) => r.id);
    let deleted = 0;
    for (const chunk of chunksOf(doomed, IN_CHUNK)) {
      const result = await exec(op, client.from(table).delete({ count: "exact" }).in("id", chunk).lt("submitted_at", cutoff));
      deleted += result.count ?? 0;
    }
    return { deleted, kept: expired.length - doomed.length };
  }

  async function tenantIdFor(op: string, slug: string): Promise<string> {
    const row = await one(op, IdRow, client.from("tenants").select("id").eq("slug", slug).maybeSingle());
    if (!row) throw new DbError("not_found", op, {}, "No tenant for that slug.");
    return row.id;
  }

  async function tenantBySlug(op: string, slug: string): Promise<TenantRow | null> {
    const raw = await one(op, TenantRaw, client.from("tenants").select(TENANT_COLS).eq("slug", slug).maybeSingle());
    return raw ? toTenant(raw) : null;
  }

  async function patchTenant(op: string, slug: string, columns: Record<string, unknown>): Promise<TenantRow> {
    if (Object.keys(columns).length === 0) {
      const current = await tenantBySlug(op, slug);
      if (!current) throw new DbError("not_found", op, {}, "No tenant for that slug.");
      return current;
    }
    const updated = await rows(op, TenantRaw, client.from("tenants").update(columns).eq("slug", slug).select(TENANT_COLS));
    const first = updated[0];
    if (!first) throw new DbError("not_found", op, {}, "No tenant for that slug.");
    return toTenant(first);
  }

  // ---- sites helpers

  async function siteById(op: string, tenantId: string, siteId: string, slug: string): Promise<SiteRow | null> {
    if (!isUuid(siteId)) return null;
    const raw = await one(
      op,
      SiteRaw,
      client.from("sites").select(SITE_COLS).eq("id", siteId).eq("tenant_id", tenantId).maybeSingle(),
    );
    return raw ? toSite(raw, slug) : null;
  }

  async function readySites(op: string, tenantId: string, slug: string): Promise<SiteRow[]> {
    const raws = await rows(
      op,
      SiteRaw,
      client.from("sites").select(SITE_COLS).eq("tenant_id", tenantId).eq("status", "ready").order("version", { ascending: true }),
    );
    return raws.map((raw) => toSite(raw, slug));
  }

  async function begin(op: string, slug: string, tenantId: string, start: GenerationStart): Promise<SiteRow> {
    for (let attempt = 1; ; attempt += 1) {
      const latest = await one(
        op,
        z.object({ version: z.number().int() }),
        client.from("sites").select("version").eq("tenant_id", tenantId).order("version", { ascending: false }).limit(1).maybeSingle(),
      );
      const id = randomUUID();
      try {
        const inserted = await rows(
          op,
          SiteRaw,
          client
            .from("sites")
            .upsert(
              {
                id,
                tenant_id: tenantId,
                version: (latest?.version ?? 0) + 1,
                status: "generating",
                plan_json: {},
                started_at: start.startedAt,
                channel: start.channel ?? null,
              },
              { onConflict: "id", ignoreDuplicates: true },
            )
            .select(SITE_COLS),
        );
        const row = inserted[0] ? toSite(inserted[0], slug) : await siteById(op, tenantId, id, slug);
        if (!row) throw new DbError("malformed_response", op, {}, "Inserted site row was not returned.");
        return row;
      } catch (error) {
        // Two writers took the same next version; take the one after it.
        const versionRace = error instanceof DbError && error.kind === "conflict" && attempt < VERSION_ATTEMPTS;
        if (!versionRace) throw error;
      }
    }
  }

  async function supersede(op: string, tenantId: string, siteId: string, output: GenerationOutput): Promise<void> {
    await exec(
      op,
      client
        .from("sites")
        .update({ status: "superseded", ...generationColumns(output) })
        .eq("id", siteId)
        .eq("tenant_id", tenantId)
        .eq("status", "generating"),
    );
  }

  async function complete(
    op: string,
    slug: string,
    tenantId: string,
    siteId: string,
    output: GenerationOutput,
  ): Promise<{ inserted: boolean; site: SiteRow }> {
    const mine = await siteById(op, tenantId, siteId, slug);
    if (!mine) throw new DbError("not_found", op, {}, "No generating site with that id for that tenant.");
    if (mine.status === "ready") return { inserted: true, site: mine };
    if (mine.status === "superseded") {
      const served = pickReady(await readySites(op, tenantId, slug));
      if (served) return { inserted: false, site: served };
    }
    if (mine.status !== "generating") throw new DbError("not_found", op, {}, "That site is not generating.");

    if (output.pages.length > 0) {
      await exec(
        op,
        client.from("site_pages").upsert(
          output.pages.map((page) => ({
            id: randomUUID(),
            site_id: siteId,
            path: page.path,
            title: page.title,
            meta: page.meta ?? {},
            sections: page.sections,
            rendered_html: page.renderedHtml,
          })),
          { onConflict: "site_id,path", ignoreDuplicates: true },
        ),
      );
    }

    // First ready wins (ADR-0012 decision 2). Checked after the pages are
    // written so the window before the flip is one round trip.
    const existing = pickReady(await readySites(op, tenantId, slug));
    if (existing && existing.id !== siteId) {
      await supersede(op, tenantId, siteId, output);
      return { inserted: false, site: existing };
    }

    try {
      await exec(
        op,
        client
          .from("sites")
          .update({ status: "ready", ...generationColumns(output) })
          .eq("id", siteId)
          .eq("tenant_id", tenantId)
          .eq("status", "generating"),
      );
    } catch (error) {
      // A future partial unique index on one ready row per tenant refuses
      // the loser here; treat it exactly like the pre-check.
      if (!(error instanceof DbError && error.kind === "conflict")) throw error;
      await supersede(op, tenantId, siteId, output);
      const served = pickReady(await readySites(op, tenantId, slug));
      if (!served) throw error;
      return { inserted: false, site: served };
    }

    const ready = await readySites(op, tenantId, slug);
    const winner = pickReady(ready);
    if (winner && winner.id !== siteId) {
      await exec(op, client.from("sites").update({ status: "superseded" }).eq("id", siteId).eq("tenant_id", tenantId));
      return { inserted: false, site: winner };
    }
    const settled = await siteById(op, tenantId, siteId, slug);
    if (!settled) throw new DbError("malformed_response", op, {}, "Completed site row was not returned.");
    return { inserted: true, site: settled };
  }

  async function fail(op: string, slug: string, tenantId: string, siteId: string, failure: GenerationFailure): Promise<SiteRow> {
    const columns: Record<string, unknown> = {
      status: "qa_failed",
      last_error: failure.error,
      finished_at: failure.at,
      qa_report: failure.qaReport ?? null,
    };
    if (failure.planJson !== undefined) columns["plan_json"] = failure.planJson;
    if (failure.channel !== undefined) columns["channel"] = failure.channel;
    if (failure.startedAt !== undefined) columns["started_at"] = failure.startedAt;
    if (failure.costUsd !== undefined) columns["gen_cost_usd"] = failure.costUsd;
    if (failure.ms !== undefined) columns["gen_ms"] = Math.round(failure.ms);

    const updated = await rows(
      op,
      SiteRaw,
      client
        .from("sites")
        .update(columns)
        .eq("id", siteId)
        .eq("tenant_id", tenantId)
        .eq("status", "generating")
        .select(SITE_COLS),
    );
    if (updated[0]) return toSite(updated[0], slug);
    const current = await siteById(op, tenantId, siteId, slug);
    if (current?.status === "qa_failed") return current;
    throw new DbError("not_found", op, {}, "No generating site with that id for that tenant.");
  }

  // ---- promote helpers (0013)

  async function servedRow(op: string, slug: string): Promise<ServedSiteRow | null> {
    const raw = await one(
      op,
      ServedSiteRaw,
      client
        .from("sites")
        .select(`${SITE_COLS}, plan_json, tenants!inner(slug), site_pages(path, title, meta, sections, rendered_html)`)
        .eq("tenants.slug", slug)
        .eq("status", "ready")
        .order("version", { ascending: true })
        .limit(1)
        .maybeSingle(),
    );
    if (!raw) return null;
    return { ...toSite(raw, slug), pages: storedPages(raw.site_pages), planJson: raw.plan_json ?? null };
  }

  async function stampBuiltFacts(op: string, slug: string, input: { siteId: string; factsSha256: string; builtFacts: unknown }): Promise<boolean> {
    const tenantId = await tenantIdFor(op, slug);
    const current = await one(
      op,
      PlanOnly,
      client.from("sites").select("plan_json").eq("id", input.siteId).eq("tenant_id", tenantId).eq("status", "ready").maybeSingle(),
    );
    const plan = current?.plan_json;
    if (!plan || typeof plan !== "object" || Array.isArray(plan)) return false;
    const fields = plan as Record<string, unknown>;
    if (fields["factsSha256"] !== input.factsSha256 || fields["builtFacts"] !== undefined) return false;
    const updated = await rows(
      op,
      IdRow,
      client
        .from("sites")
        .update({ plan_json: { ...fields, builtFacts: input.builtFacts } })
        .eq("id", input.siteId)
        .eq("tenant_id", tenantId)
        .eq("status", "ready")
        .eq("plan_json->>factsSha256", input.factsSha256)
        .is("plan_json->builtFacts", null)
        .select("id"),
    );
    return updated.length > 0;
  }

  /**
   * After a promote whose answer never arrived (a timeout, a dropped socket,
   * a 5xx), the swap may have committed. It did when `replaces` is now
   * superseded and what is served carries exactly this output: the same
   * plan, times, QA report and page bytes. Then the answer is `promoted`;
   * otherwise null, and the caller rethrows. Never a guess in the other
   * direction: an unproven swap is an error, not `stale`.
   */
  async function reconcilePromote(op: string, slug: string, tenantId: string, replaces: string, output: GenerationOutput): Promise<SiteRow | null> {
    const replaced = await siteById(op, tenantId, replaces, slug);
    if (replaced?.status !== "superseded") return null;
    const served = await servedRow(op, slug);
    if (!served || served.id === replaces) return null;
    const same =
      canonicalJson(served.planJson) === canonicalJson(output.planJson) &&
      canonicalJson(served.qaReport) === canonicalJson(output.qaReport) &&
      served.startedAt === iso(output.startedAt) &&
      served.finishedAt === iso(output.finishedAt) &&
      served.pages.length === output.pages.length &&
      output.pages.every((page) => served.pages.some((p) => p.path === page.path && p.renderedHtml === page.renderedHtml));
    if (!same) return null;
    const { pages: _pages, planJson: _plan, ...row } = served;
    return row;
  }

  async function promote(slug: string, replaces: string, output: GenerationOutput): Promise<SitePromoteResult> {
    const op = "sites.promote";
    const tenantId = await tenantIdFor(op, slug);
    const stale = async (): Promise<SitePromoteResult> => ({ outcome: "stale", served: pickReady(await readySites(op, tenantId, slug)) });
    // A replaces that is not a uuid can never be the served row.
    if (!isUuid(replaces)) return stale();
    // 0013 would meet a repeated path as a 23505 inside the function, which
    // the contract reads as stale; it is a caller bug, so say so first.
    if (new Set(output.pages.map((p) => p.path)).size !== output.pages.length) {
      throw new DbError("invalid_request", op, { code: "22023" }, "Page paths are unique per site.");
    }
    const args = { p_slug: slug, p_replaces: replaces, p_site: generationColumns(output), p_pages: promotePages(output.pages) };

    for (let attempt = 1; ; attempt += 1) {
      let newId: string;
      try {
        // One POST to /rpc/promote_site, never retried by the fetch layer (a
        // plain POST is not repeat safe): a repeat after a landed swap would
        // read as stale.
        const { data } = await exec(op, client.rpc(PROMOTE_SITE_RPC, args));
        newId = parse(op, z.string().uuid(), data);
      } catch (error) {
        if (!(error instanceof DbError)) throw error;
        if (error.code !== null && PROMOTE_STALE_CODES.has(error.code)) return stale();
        if (error.code === "NL404") throw new DbError("not_found", op, { code: error.code, status: error.status }, "No tenant for that slug.");
        if (error.code === "22023") throw new DbError("invalid_request", op, { code: error.code, status: error.status }, "The promote payload is not the shape 0013 takes.");
        // A deadlock rolled the whole call back, so a second try is safe.
        if (error.code === "40P01" && attempt < PROMOTE_ATTEMPTS) continue;
        if (error.kind === "timeout" || error.kind === "transport" || error.kind === "upstream") {
          const landed = await reconcilePromote(op, slug, tenantId, replaces, output);
          if (landed) return { outcome: "promoted", site: landed };
        }
        throw error;
      }
      const site = await siteById(op, tenantId, newId, slug);
      if (!site) throw new DbError("malformed_response", op, {}, "The promoted site row was not returned.");
      return { outcome: "promoted", site };
    }
  }

  /**
   * A marked row: one insert, born `superseded` at the tenant's next version,
   * no pages, so it is never served, never read as the tenant's generation
   * failure and never seen as generating. The one mechanism behind both marks,
   * `promote_failed` and `regenerate_discarded`. Returns the new row's id.
   */
  async function insertMarkedRow(op: string, tenantId: string, columns: Record<string, unknown>): Promise<string> {
    for (let attempt = 1; ; attempt += 1) {
      const latest = await one(
        op,
        z.object({ version: z.number().int() }),
        client.from("sites").select("version").eq("tenant_id", tenantId).order("version", { ascending: false }).limit(1).maybeSingle(),
      );
      const id = randomUUID();
      try {
        await exec(
          op,
          client.from("sites").upsert(
            { ...columns, id, tenant_id: tenantId, version: (latest?.version ?? 0) + 1, status: "superseded" },
            { onConflict: "id", ignoreDuplicates: true },
          ),
        );
        return id;
      } catch (error) {
        // Another writer took the same next version; take the one after it.
        const versionRace = error instanceof DbError && error.kind === "conflict" && attempt < VERSION_ATTEMPTS;
        if (!versionRace) throw error;
      }
    }
  }

  /** A promote failure as a marked row (types.ts, `recordPromoteFailure`). */
  async function recordPromoteFailure(slug: string, failure: GenerationFailure): Promise<void> {
    const op = "sites.recordPromoteFailure";
    if (Number.isNaN(new Date(failure.at).getTime())) throw new DbError("constraint", op, { code: "22007" }, "Not a timestamp.");
    const tenantId = await tenantIdFor(op, slug);
    await insertMarkedRow(op, tenantId, {
      plan_json: failure.planJson ?? {},
      channel: PROMOTE_FAILURE_CHANNEL,
      started_at: failure.startedAt ?? failure.at,
      finished_at: failure.at,
      qa_report: failure.qaReport ?? null,
      last_error: failure.error,
    });
  }

  /**
   * A discarded regenerate candidate as the second mark (types.ts,
   * `recordRegenerateDiscard`, ADR-0023 decision 4): the same insert, channel
   * `regenerate_discarded`, the reason in `last_error`, the spend in
   * `gen_cost_usd` and `gen_ms`. Nothing served is read or written.
   */
  async function recordRegenerateDiscard(slug: string, discard: RegenerateDiscard): Promise<SiteRow> {
    const op = "sites.recordRegenerateDiscard";
    const tenantId = await tenantIdFor(op, slug);
    const problem = regenerateDiscardProblem(discard);
    if (problem) throw new DbError("invalid_request", op, { code: "22023" }, problem);
    const id = await insertMarkedRow(op, tenantId, {
      plan_json: discard.planJson ?? {},
      channel: REGENERATE_DISCARD_CHANNEL,
      gen_cost_usd: discard.costUsd,
      gen_ms: Math.round(discard.ms),
      started_at: discard.startedAt,
      finished_at: discard.finishedAt,
      qa_report: discard.qaReport ?? null,
      last_error: regenerateDiscardError(discard),
    });
    const row = await siteById(op, tenantId, id, slug);
    if (!row) throw new DbError("malformed_response", op, {}, "The discard row was not returned.");
    return row;
  }

  /**
   * The third mark (types.ts `recordDraft`, ADR-0041): the marked row, then
   * its pages. A row whose pages did not all land has no stored inputs that
   * parse, so it can never read as a current draft and is never promoted.
   */
  async function recordDraft(slug: string, output: GenerationOutput): Promise<SiteRow> {
    const op = "sites.recordDraft";
    const tenantId = await tenantIdFor(op, slug);
    const problem = promoteOutputProblem(output);
    if (problem) throw new DbError("invalid_request", op, { code: "22023" }, problem);
    const id = await insertMarkedRow(op, tenantId, { ...generationColumns(output), channel: FACT_DRAFT_CHANNEL });
    await exec(
      op,
      client.from("site_pages").upsert(
        output.pages.map((page) => ({
          id: randomUUID(),
          site_id: id,
          path: page.path,
          title: page.title,
          meta: page.meta ?? {},
          sections: page.sections,
          rendered_html: page.renderedHtml,
        })),
        { onConflict: "site_id,path", ignoreDuplicates: true },
      ),
    );
    const row = await siteById(op, tenantId, id, slug);
    if (!row) throw new DbError("malformed_response", op, {}, "The draft row was not returned.");
    return row;
  }

  async function draftRow(op: string, slug: string): Promise<ServedSiteRow | null> {
    const raw = await one(
      op,
      ServedSiteRaw,
      client
        .from("sites")
        .select(`${SITE_COLS}, plan_json, tenants!inner(slug), site_pages(path, title, meta, sections, rendered_html)`)
        .eq("tenants.slug", slug)
        .eq("channel", FACT_DRAFT_CHANNEL)
        .order("version", { ascending: false })
        .limit(1)
        .maybeSingle(),
    );
    if (!raw) return null;
    return { ...toSite(raw, slug), pages: storedPages(raw.site_pages), planJson: raw.plan_json ?? null };
  }

  /**
   * Supersede the tenant's `qa_failed` rows (types.ts, `supersedeFailed`): the
   * audited status move behind the generation console's clear-failed control.
   * Filtered on `(tenant_id, status = 'qa_failed')` and returning the ids it
   * moved, so a row a concurrent call already moved no longer matches and only
   * one caller counts the supersede. An unknown slug is a no-op, never a
   * throw. Never a delete, and never a `ready` row (ADR-0023 decision 8).
   */
  async function supersedeCurrent(op: string, slug: string): Promise<{ superseded: boolean }> {
    const idRow = await one(op, IdRow, client.from("tenants").select("id").eq("slug", slug).maybeSingle());
    if (!idRow) return { superseded: false };
    const moved = await rows(
      op,
      IdRow,
      client
        .from("sites")
        .update({ status: "superseded" })
        .eq("tenant_id", idRow.id)
        .eq("status", "qa_failed")
        .select("id"),
    );
    return { superseded: moved.length > 0 };
  }

  // ---- subscriptions helpers

  const LedgerRaw = z.object({
    tenant_id: z.string(),
    processed_event_keys: z.array(z.string()),
    receipts: z.array(Receipt),
    updated_at: z.string(),
  });

  /**
   * Grow-only append with compare-and-set on `updated_at`: read the ledger,
   * return early if the entry is present, else write the extended array
   * only if `updated_at` is still what was read. `updated_at` moves strictly
   * forward on every append, so two appends in the same millisecond cannot
   * both pass the check.
   */
  async function appendLedger(
    op: string,
    slug: string,
    has: (ledger: z.infer<typeof LedgerRaw>) => boolean,
    extend: (ledger: z.infer<typeof LedgerRaw>) => Record<string, unknown>,
  ): Promise<{ appended: boolean }> {
    for (let attempt = 1; attempt <= CAS_ATTEMPTS; attempt += 1) {
      const ledger = await one(
        op,
        LedgerRaw,
        client
          .from("subscriptions")
          .select("tenant_id, processed_event_keys, receipts, updated_at, tenants!inner(slug)")
          .eq("tenants.slug", slug)
          .maybeSingle(),
      );
      if (!ledger) throw new DbError("not_found", op, {}, "No subscription for that slug.");
      if (has(ledger)) return { appended: false };

      const previous = new Date(ledger.updated_at).getTime();
      const next = new Date(Math.max(now().getTime(), previous + 1)).toISOString();
      const written = await rows(
        op,
        z.object({ tenant_id: z.string() }),
        client
          .from("subscriptions")
          .update({ ...extend(ledger), updated_at: next })
          .eq("tenant_id", ledger.tenant_id)
          .eq("updated_at", ledger.updated_at)
          .select("tenant_id"),
      );
      if (written.length === 1) return { appended: true };
    }
    throw new DbError("conflict", op, {}, "The ledger kept changing under the append; retry later.");
  }

  // ---- stock helpers (0011)

  async function stockPhotoById(op: string, id: string): Promise<StockPhotoRow | null> {
    if (!isUuid(id)) return null;
    const raw = await one(op, StockPhotoRaw, client.from(STOCK_PHOTOS_TABLE).select(STOCK_PHOTO_COLS).eq("id", id).maybeSingle());
    return raw ? toStockPhoto(raw) : null;
  }

  async function stockPhotoByKey(op: string, provider: string, providerPhotoId: string, pack: string): Promise<StockPhotoRow | null> {
    // The table holds pexels only, so any other provider matches nothing.
    if (provider !== "pexels") return null;
    const raw = await one(
      op,
      StockPhotoRaw,
      client
        .from(STOCK_PHOTOS_TABLE)
        .select(STOCK_PHOTO_COLS)
        .eq("provider", provider)
        .eq("provider_photo_id", providerPhotoId)
        .eq("pack", pack)
        .maybeSingle(),
    );
    return raw ? toStockPhoto(raw) : null;
  }

  /**
   * One review move: an update filtered on the source status, so a row in any
   * other status matches nothing and the database is never asked to make a
   * move 0011's trigger forbids. Zero rows is `not_found` or `conflict` by a
   * re-read. If the trigger raises anyway (a concurrent move between the
   * filter and the row lock), that P0001 is the same fact, a status that is
   * not `from`, and leaves as `conflict`.
   */
  async function moveStockPhoto(
    op: string,
    id: string,
    from: StockPhotoStatus,
    columns: Record<string, string>,
    actor: Readonly<Record<string, string>>,
  ): Promise<StockPhotoRow> {
    const problem = stockActorProblem(actor);
    if (problem) throw new DbError("invalid_request", op, {}, `The ${problem} field is blank or not a valid time.`);
    if (!isUuid(id)) throw new DbError("not_found", op, {}, "No library row with that id.");
    let updated: z.infer<typeof StockPhotoRaw>[];
    try {
      updated = await rows(
        op,
        StockPhotoRaw,
        client.from(STOCK_PHOTOS_TABLE).update(columns).eq("id", id).eq("status", from).select(STOCK_PHOTO_COLS),
      );
    } catch (error) {
      if (error instanceof DbError && error.code === "P0001") {
        throw new DbError("conflict", op, { code: error.code, status: error.status }, `The row is not ${from}.`);
      }
      throw error;
    }
    if (updated[0]) return toStockPhoto(updated[0]);
    const current = await stockPhotoById(op, id);
    if (!current) throw new DbError("not_found", op, {}, "No library row with that id.");
    throw new DbError("conflict", op, {}, `The row is not ${from}.`);
  }

  async function stockMediaFor(op: string, tenantId: string, slug: string, providerPhotoId: string): Promise<StockMediaRow | null> {
    const raw = await one(
      op,
      StockMediaRaw,
      client
        .from("media")
        .select(STOCK_MEDIA_COLS)
        .eq("tenant_id", tenantId)
        .eq("license", "pexels")
        .eq("provider_photo_id", providerPhotoId)
        .maybeSingle(),
    );
    return raw ? toStockMedia(raw, slug) : null;
  }

  // ---- owner photo links (0012), in their own module

  const photos = postgresPhotoTables({ client, run, exec, rows, one, pageAll, tenantIdFor });

  // ---- the owner's confirm step (0021), in its own module

  const facts = postgresFactConfirmTables({ client, run, exec, rows, one, pageAll, tenantIdFor });

  // ---- quote requests (0025), in their own module; counts only out

  const siteLeads = postgresSiteLeads({ client, run, exec, rows, one, pageAll, tenantIdFor }, now);

  // ---- owner change requests (0026), in their own module

  const changeRequests = postgresChangeRequests({ client, run, exec, rows, one, pageAll, tenantIdFor });
  const factEdits = postgresFactEdits({ client, run, exec, rows, one, pageAll, tenantIdFor });
  const tenantDomains = postgresTenantDomains({ client, run, exec, rows, one, pageAll, tenantIdFor });
  const publishing = postgresPublishing({ client, run, exec, rows, one, pageAll, tenantIdFor });
  const termsAcceptances = postgresTermsAcceptances({ client, run, exec, rows, one, pageAll, tenantIdFor });
  const siteOffers = postgresSiteOffers({ client, run, exec, rows, one, pageAll, tenantIdFor });
  const ownerGallery = postgresOwnerGallery({ client, run, exec, rows, one, pageAll, tenantIdFor });
  const reviewCustomers = postgresReviewCustomers({ client, run, exec, rows, one, pageAll, tenantIdFor });
  const commandService = postgresCommandService({ client, run, exec, rows, one, pageAll, tenantIdFor });
  const takedownRequests = postgresTakedownRequests({ client, run, exec, rows, one, pageAll, tenantIdFor });
  const sitePhotoHolds = postgresSitePhotoHolds({ client, run, exec, rows, one, pageAll, tenantIdFor });

  // ---- the interface

  const db: Db = {
    kind: "postgres",

    organizations: {
      getIdByName: (name) =>
        run("organizations.getIdByName", async () => {
          const found = await rows(
            "organizations.getIdByName",
            IdRow,
            client.from("organizations").select("id").eq("name", name).order("created_at", { ascending: true }).limit(1),
          );
          return found[0]?.id ?? null;
        }),
    },

    tenants: {
      getBySlug: (slug) => run("tenants.getBySlug", () => tenantBySlug("tenants.getBySlug", slug)),

      insert: (input) =>
        run("tenants.insert", async () => {
          const op = "tenants.insert";
          const row: Record<string, unknown> = {
            id: randomUUID(),
            org_id: input.orgId,
            slug: input.slug,
            status: "preview",
            business_name: input.businessName ?? null,
            city: input.city ?? null,
            vertical: input.vertical ?? null,
            preview_facts: input.previewFacts ?? null,
            preview_proof: input.previewProof ?? null,
            presentation_seed: input.presentationSeed ?? null,
            lead_id: input.leadId ?? null,
          };
          // 0069. Only written when set, so a tenant made without a request needs no column.
          if (input.intakeRequestId) row["intake_request_id"] = input.intakeRequestId;
          if (input.purgeAfter !== undefined) row["purge_after"] = input.purgeAfter;
          const inserted = await rows(
            op,
            TenantRaw,
            client.from("tenants").upsert(row, { onConflict: "slug", ignoreDuplicates: true }).select(TENANT_COLS),
          );
          if (inserted[0]) return { inserted: true, tenant: toTenant(inserted[0]) };
          const existing = await tenantBySlug(op, input.slug);
          if (!existing) throw new DbError("malformed_response", op, {}, "Insert was ignored but no row holds the slug.");
          return { inserted: false, tenant: existing };
        }),

      updatePreview: (slug, patch) =>
        run("tenants.updatePreview", () => patchTenant("tenants.updatePreview", slug, patchColumns(patch, PREVIEW_COLUMNS))),

      updateLifecycle: (slug, patch) =>
        run("tenants.updateLifecycle", () => patchTenant("tenants.updateLifecycle", slug, patchColumns(patch, LIFECYCLE_COLUMNS))),

      listForOps: () =>
        run("tenants.listForOps", async () => {
          const raws = await pageAll("tenants.listForOps", TenantOpsRaw, (from, to) =>
            client
              .from("tenants")
              .select(`${TENANT_COLS}, sites(${SITE_COLS}, site_pages(count))`)
              .order("slug", { ascending: true })
              .range(from, to),
          );
          return raws.map((raw): TenantOpsRow => {
            const tenant = toTenant(raw);
            const sites: SiteSummary[] = raw.sites.map((site) => ({
              ...toSite(site, tenant.slug),
              pageCount: site.site_pages[0]?.count ?? 0,
            }));
            return { ...tenant, ...deriveGeneration(sites) };
          });
        }),
    },

    sites: {
      beginGeneration: (slug, start) =>
        run("sites.beginGeneration", async () => {
          const op = "sites.beginGeneration";
          return begin(op, slug, await tenantIdFor(op, slug), start);
        }),

      completeGeneration: (slug, siteId, output) =>
        run("sites.completeGeneration", async () => {
          const op = "sites.completeGeneration";
          return complete(op, slug, await tenantIdFor(op, slug), siteId, output);
        }),

      failGeneration: (slug, siteId, failure) =>
        run("sites.failGeneration", async () => {
          const op = "sites.failGeneration";
          const tenantId = await tenantIdFor(op, slug);
          if (!isUuid(siteId)) throw new DbError("not_found", op, {}, "No generating site with that id for that tenant.");
          return fail(op, slug, tenantId, siteId, failure);
        }),

      insertGeneration: (slug, output) =>
        run("sites.insertGeneration", async () => {
          const op = "sites.insertGeneration";
          const tenantId = await tenantIdFor(op, slug);
          const served = pickReady(await readySites(op, tenantId, slug));
          if (served) return { inserted: false, site: served };
          const started = await begin(op, slug, tenantId, { startedAt: output.startedAt, channel: output.channel });
          return complete(op, slug, tenantId, started.id, output);
        }),

      recordFailure: (slug, failure) =>
        run("sites.recordFailure", async () => {
          const op = "sites.recordFailure";
          const tenantId = await tenantIdFor(op, slug);
          const start: GenerationStart = {
            startedAt: failure.startedAt ?? failure.at,
            ...(failure.channel !== undefined ? { channel: failure.channel } : {}),
          };
          const started = await begin(op, slug, tenantId, start);
          return fail(op, slug, tenantId, started.id, failure);
        }),

      getReady: (slug) =>
        run("sites.getReady", async () => {
          const raw = await one(
            "sites.getReady",
            ReadySiteRaw,
            client
              .from("sites")
              .select(`${SITE_COLS}, tenants!inner(slug), site_pages(path, title, meta, sections, rendered_html)`)
              .eq("tenants.slug", slug)
              .eq("status", "ready")
              .order("version", { ascending: true })
              .limit(1)
              .maybeSingle(),
          );
          if (!raw) return null;
          const site: StoredSiteRow = { ...toSite(raw, slug), pages: storedPages(raw.site_pages) };
          return site;
        }),

      getLatest: (slug) =>
        run("sites.getLatest", async () => {
          const raws = await rows(
            "sites.getLatest",
            SiteRaw,
            client
              .from("sites")
              .select(`${SITE_COLS}, tenants!inner(slug)`)
              .eq("tenants.slug", slug)
              .order("version", { ascending: false })
              .limit(1),
          );
          return raws[0] ? toSite(raws[0], slug) : null;
        }),

      getServed: (slug) => run("sites.getServed", () => servedRow("sites.getServed", slug)),
      stampBuiltFacts: (slug, input) => run("sites.stampBuiltFacts", () => stampBuiltFacts("sites.stampBuiltFacts", slug, input)),

      promote: (slug, input) => run("sites.promote", () => promote(slug, input.replaces, input.output)),

      recordPromoteFailure: (slug, failure) => run("sites.recordPromoteFailure", () => recordPromoteFailure(slug, failure)),
      recordRegenerateDiscard: (slug, discard) => run("sites.recordRegenerateDiscard", () => recordRegenerateDiscard(slug, discard)),
      recordDraft: (slug, output) => run("sites.recordDraft", () => recordDraft(slug, output)),
      getDraft: (slug) => run("sites.getDraft", () => draftRow("sites.getDraft", slug)),

      getLatestFailure: (slug) =>
        run("sites.getLatestFailure", async () => {
          const raws = await rows(
            "sites.getLatestFailure",
            SiteRaw,
            client
              .from("sites")
              .select(`${SITE_COLS}, tenants!inner(slug)`)
              .eq("tenants.slug", slug)
              .eq("status", "qa_failed")
              .order("version", { ascending: false })
              .limit(1),
          );
          const latest = pickLatestFailure(raws);
          return latest ? toSite(latest, slug) : null;
        }),

      supersedeFailed: (slug) => run("sites.supersedeFailed", () => supersedeCurrent("sites.supersedeFailed", slug)),
    },

    subscriptions: {
      getBySlug: (slug) =>
        run("subscriptions.getBySlug", async () => {
          const raw = await one(
            "subscriptions.getBySlug",
            SubRaw,
            client.from("subscriptions").select(`${SUB_COLS}, tenants!inner(slug)`).eq("tenants.slug", slug).maybeSingle(),
          );
          return raw ? toSubscription(raw, slug) : null;
        }),

      upsert: (slug, fields) =>
        run("subscriptions.upsert", async () => {
          const op = "subscriptions.upsert";
          const liveProblem = subscriptionLiveProblem((fields as { live?: unknown }).live);
          if (liveProblem) throw new DbError("invalid_request", op, {}, liveProblem);
          const tenantId = await tenantIdFor(op, slug);
          const written = await rows(
            op,
            SubRaw,
            client
              .from("subscriptions")
              .upsert(
                { tenant_id: tenantId, ...subscriptionColumns(fields), updated_at: now().toISOString() },
                { onConflict: "tenant_id" },
              )
              .select(SUB_COLS),
          );
          const first = written[0];
          if (!first) throw new DbError("malformed_response", op, {}, "Upserted subscription row was not returned.");
          return toSubscription(first, slug);
        }),

      getVersioned: (slug) =>
        run("subscriptions.getVersioned", async () => {
          const raw = await one(
            "subscriptions.getVersioned",
            SubRaw,
            client.from("subscriptions").select(`${SUB_COLS}, tenants!inner(slug)`).eq("tenants.slug", slug).maybeSingle(),
          );
          // The version is `updated_at` as PostgREST returned it, never the
          // millisecond `iso()` of the row: a microsecond value written by a
          // default or a hand edit must still match on the next `eq`.
          return raw ? { row: toSubscription(raw, slug), version: raw.updated_at } : { row: null, version: null };
        }),

      // Issue #298: no migration. The compare is the existing `updated_at`
      // column, and the scalars and both ledgers go in ONE statement, so an
      // event key lands with its own status or not at all. A first row is an
      // insert that does nothing on conflict, so two first writers cannot
      // both win.
      writeIfCurrent: (slug, version, fields, ledgers) =>
        run("subscriptions.writeIfCurrent", async () => {
          const op = "subscriptions.writeIfCurrent";
          const liveProblem = subscriptionLiveProblem((fields as { live?: unknown }).live);
          if (liveProblem) throw new DbError("invalid_request", op, {}, liveProblem);
          const receipts = ledgers.receipts.map((r) => {
            const parsed = RECEIPT_ROW.safeParse(r);
            if (!parsed.success) throw new DbError("invalid_request", op, {}, receiptRowProblem(r) ?? undefined);
            return parsed.data;
          });
          const body = {
            ...subscriptionColumns(fields),
            processed_event_keys: [...new Set(ledgers.processedEventKeys)],
            receipts: [...new Map(receipts.map((r) => [r.key, r])).values()],
          };
          const tenantId = await tenantIdFor(op, slug);
          if (version === null) {
            const inserted = await rows(
              op,
              SubRaw,
              client
                .from("subscriptions")
                .upsert({ tenant_id: tenantId, ...body, updated_at: now().toISOString() }, { onConflict: "tenant_id", ignoreDuplicates: true })
                .select(SUB_COLS),
            );
            const first = inserted[0];
            return first ? { written: true as const, row: toSubscription(first, slug), version: first.updated_at } : { written: false as const };
          }
          const previous = new Date(version).getTime();
          const next = new Date(Math.max(now().getTime(), previous + 1)).toISOString();
          const updated = await rows(
            op,
            SubRaw,
            client.from("subscriptions").update({ ...body, updated_at: next }).eq("tenant_id", tenantId).eq("updated_at", version).select(SUB_COLS),
          );
          const first = updated[0];
          return first ? { written: true as const, row: toSubscription(first, slug), version: first.updated_at } : { written: false as const };
        }),

      appendProcessedEventKey: (slug, key) =>
        run("subscriptions.appendProcessedEventKey", () =>
          appendLedger(
            "subscriptions.appendProcessedEventKey",
            slug,
            (ledger) => ledger.processed_event_keys.includes(key),
            (ledger) => ({ processed_event_keys: [...ledger.processed_event_keys, key] }),
          ),
        ),

      appendReceipt: (slug, receipt) =>
        run("subscriptions.appendReceipt", () => {
          // Checked before any read or write: a row the read schema cannot
          // parse back would make the whole subscription unreadable.
          // Only the parsed row is written, so no extra key rides along.
          const parsed = RECEIPT_ROW.safeParse(receipt);
          if (!parsed.success) throw new DbError("invalid_request", "subscriptions.appendReceipt", {}, receiptRowProblem(receipt) ?? undefined);
          const row = parsed.data;
          return appendLedger(
            "subscriptions.appendReceipt",
            slug,
            (ledger) => ledger.receipts.some((r) => r.key === row.key),
            (ledger) => ({ receipts: [...ledger.receipts, row] }),
          );
        }),

      listForOps: () =>
        run("subscriptions.listForOps", async () => {
          const raws = await pageAll("subscriptions.listForOps", SubWithSlugRaw, (from, to) =>
            client
              .from("subscriptions")
              .select(`${SUB_COLS}, tenants!inner(slug)`)
              .order("tenant_id", { ascending: true })
              .range(from, to),
          );
          return raws
            .map((raw) => toSubscription(raw, raw.tenants.slug))
            .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
        }),

      // Issue #38. Owner emails are stored as the account's own address,
      // already trimmed and lowercased (`normalizeEmail` at sign-in), so an
      // exact match on the normalized value is the case-blind compare.
      planHeldElsewhere: (slug, ownerEmails) =>
        run("subscriptions.planHeldElsewhere", async () => {
          const op = "subscriptions.planHeldElsewhere";
          const own = await one(op, TenantPlaceRow, client.from("tenants").select("id, place_id").eq("slug", slug).maybeSingle());
          const emails = [...new Set(ownerEmails.map(normalizeEmail).filter((e) => e !== ""))];
          for (const email of emails) {
            let query = client.from("subscriptions").select("tenant_id").eq("owner_email", email).in("state", PLAN_HELD);
            if (own) query = query.neq("tenant_id", own.id);
            if ((await rows(op, TenantIdRow, query.limit(1))).length > 0) return true;
          }
          const placeId = own?.place_id?.trim() ?? "";
          if (!own || placeId === "") return false;
          const twins = await rows(op, IdRow, client.from("tenants").select("id").eq("place_id", placeId).neq("id", own.id).limit(PLACE_TWIN_LIMIT));
          if (twins.length === 0) return false;
          const held = await rows(
            op,
            TenantIdRow,
            client
              .from("subscriptions")
              .select("tenant_id")
              .in(
                "tenant_id",
                twins.map((t) => t.id),
              )
              .in("state", PLAN_HELD)
              .limit(1),
          );
          return held.length > 0;
        }),

      // Issue #85. Exact match on the normalized address, as above; slugs only.
      slugsOwnedBy: (ownerEmail) =>
        run("subscriptions.slugsOwnedBy", async () => {
          const email = normalizeEmail(ownerEmail);
          if (email === "") return [];
          const found = await rows(
            "subscriptions.slugsOwnedBy",
            OwnedSlugRow,
            client.from("subscriptions").select("tenants!inner(slug)").eq("owner_email", email).limit(OWNED_SLUGS_LIMIT),
          );
          return [...new Set(found.map((r) => r.tenants.slug))].sort();
        }),
    },

    accounts: {
      getById: (id) =>
        run("accounts.getById", async () => {
          const raw = await one("accounts.getById", AccountRaw, client.from("accounts").select(ACCOUNT_COLS).eq("id", id).maybeSingle());
          return raw ? toAccount(raw) : null;
        }),

      getByEmail: (email) =>
        run("accounts.getByEmail", async () => {
          const raw = await one(
            "accounts.getByEmail",
            AccountRaw,
            client.from("accounts").select(ACCOUNT_COLS).eq("email", email).maybeSingle(),
          );
          return raw ? toAccount(raw) : null;
        }),

      insert: (input) =>
        run("accounts.insert", async () => {
          const op = "accounts.insert";
          const row: Record<string, unknown> = { id: input.id, email: input.email };
          if (input.createdAt !== undefined) row["created_at"] = input.createdAt;
          const inserted = await rows(
            op,
            AccountRaw,
            client.from("accounts").upsert(row, { onConflict: "id", ignoreDuplicates: true }).select(ACCOUNT_COLS),
          );
          if (inserted[0]) return { inserted: true, account: toAccount(inserted[0]) };
          const existing = await one(op, AccountRaw, client.from("accounts").select(ACCOUNT_COLS).eq("id", input.id).maybeSingle());
          if (!existing) throw new DbError("malformed_response", op, {}, "Insert was ignored but no row holds the id.");
          return { inserted: false, account: toAccount(existing) };
        }),
    },

    sessions: {
      insert: (session) =>
        run("sessions.insert", async () => {
          const inserted = await rows(
            "sessions.insert",
            IdRow,
            client
              .from("account_sessions")
              .upsert(
                {
                  id: session.id,
                  account_id: session.accountId,
                  email: session.email,
                  tenant_slug: session.slug,
                  created_at: session.createdAt,
                  expires_at: session.expiresAt,
                },
                { onConflict: "id", ignoreDuplicates: true },
              )
              .select("id"),
          );
          return { inserted: inserted.length === 1 };
        }),

      getLive: (id, at) =>
        run("sessions.getLive", async () => {
          if (!isUuid(id)) return null;
          const raw = await one(
            "sessions.getLive",
            SessionRaw,
            client
              .from("account_sessions")
              .select(SESSION_COLS)
              .eq("id", id)
              .gt("expires_at", (at ?? now()).toISOString())
              .maybeSingle(),
          );
          if (!raw) return null;
          return {
            id: raw.id,
            accountId: raw.account_id,
            email: raw.email,
            slug: raw.tenant_slug,
            createdAt: iso(raw.created_at),
            expiresAt: iso(raw.expires_at),
          };
        }),

      expire: (id, at) =>
        run("sessions.expire", async () => {
          if (!isUuid(id)) return;
          const when = (at ?? now()).toISOString();
          await exec("sessions.expire", client.from("account_sessions").update({ expires_at: when }).eq("id", id).gt("expires_at", when));
        }),

      deleteExpired: (at) =>
        run("sessions.deleteExpired", async () => {
          const result = await exec(
            "sessions.deleteExpired",
            client
              .from("account_sessions")
              .delete({ count: "exact" })
              .lte("expires_at", (at ?? now()).toISOString()),
          );
          return { deleted: result.count ?? 0 };
        }),
    },

    interest: {
      insert: (input) =>
        run("interest.insert", async () => {
          const op = "interest.insert";
          const id = input.id ?? randomUUID();
          const inserted = await rows(
            op,
            InterestRaw,
            client
              .from(INTEREST_TABLE)
              .upsert(
                {
                  id,
                  business_name: input.businessName,
                  email: input.email,
                  city: input.city ?? null,
                  state: input.state ?? null,
                  submitted_at: input.submittedAt,
                },
                { onConflict: "id", ignoreDuplicates: true },
              )
              .select(INTEREST_COLS),
          );
          if (inserted[0]) return toInterest(inserted[0]);
          const existing = await one(op, InterestRaw, client.from(INTEREST_TABLE).select(INTEREST_COLS).eq("id", id).maybeSingle());
          if (!existing) throw new DbError("malformed_response", op, {}, "Insert was ignored but no row holds the id.");
          return toInterest(existing);
        }),

      listForOps: () =>
        run("interest.listForOps", async () => {
          const raws = await pageAll("interest.listForOps", InterestRaw, (from, to) =>
            client
              .from(INTEREST_TABLE)
              .select(INTEREST_COLS)
              .order("submitted_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to),
          );
          return raws.map(toInterest);
        }),

      canDelete: () => run("interest.canDelete", () => canDeleteFrom("interest.canDelete", INTEREST_TABLE)),

      purgeSubmittedBefore: (cutoff) =>
        run("interest.purgeSubmittedBefore", () => purgeRequestsBefore("interest.purgeSubmittedBefore", INTEREST_TABLE, cutoff)),
    },

    tradeIntake: {
      insert: (input) =>
        run("tradeIntake.insert", async () => {
          const op = "tradeIntake.insert";
          const id = input.id ?? randomUUID();
          const inserted = await rows(
            op,
            TradeIntakeRaw,
            client
              .from(TRADE_INTAKE_TABLE)
              .upsert(
                {
                  id,
                  business_name: input.businessName,
                  trade: input.trade,
                  website: input.website,
                  owner_name: input.ownerName,
                  email: input.email,
                  phone: input.phone,
                  accepts_texts: input.acceptsTexts,
                  city: input.city,
                  state: input.state ?? null,
                  towns: [...input.towns],
                  services: [...input.services],
                  hours: input.hours,
                  emergency: input.emergency,
                  license: input.license,
                  street: input.street ?? null,
                  notes: input.notes,
                  consent_email: input.consentEmail,
                  submitted_at: input.submittedAt,
                  ...(input.isTest ? { is_test: true } : {}),
                },
                { onConflict: "id", ignoreDuplicates: true },
              )
              .select(TRADE_INTAKE_INSERT_COLS),
          );
          if (inserted[0]) return toTradeIntake(inserted[0]);
          const existing = await one(op, TradeIntakeRaw, client.from(TRADE_INTAKE_TABLE).select(TRADE_INTAKE_INSERT_COLS).eq("id", id).maybeSingle());
          if (!existing) throw new DbError("malformed_response", op, {}, "Insert was ignored but no row holds the id.");
          return toTradeIntake(existing);
        }),

      listForOps: () =>
        run("tradeIntake.listForOps", async () => {
          const raws = await pageAll("tradeIntake.listForOps", TradeIntakeRaw, (from, to) =>
            client
              .from(TRADE_INTAKE_TABLE)
              .select(TRADE_INTAKE_COLS)
              .order("submitted_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to),
          );
          return raws.map(toTradeIntake);
        }),

      canDelete: () => run("tradeIntake.canDelete", () => canDeleteFrom("tradeIntake.canDelete", TRADE_INTAKE_TABLE)),

      purgeSubmittedBefore: (cutoff) =>
        run("tradeIntake.purgeSubmittedBefore", () => purgeRequestsBefore("tradeIntake.purgeSubmittedBefore", TRADE_INTAKE_TABLE, cutoff)),
    },

    suppressions: {
      insert: (event) =>
        run("suppressions.insert", async () => {
          const inserted = await rows(
            "suppressions.insert",
            IdRow,
            client
              .from("outbound_suppressions")
              // ignore-duplicates, never merge: a merge is an UPDATE, which
              // 0006's trigger refuses (ADR-0017 decision 4).
              .upsert(
                {
                  id: event.id,
                  normalized_email: normalizeEmail(event.normalizedEmail),
                  reason: event.reason,
                  source: event.source,
                  occurred_at: event.occurredAt,
                },
                { onConflict: "id", ignoreDuplicates: true },
              )
              .select("id"),
          );
          return { inserted: inserted.length === 1 };
        }),

      existsByNormalizedEmail: (email) =>
        run("suppressions.existsByNormalizedEmail", async () => {
          const found = await rows(
            "suppressions.existsByNormalizedEmail",
            IdRow,
            client.from("outbound_suppressions").select("id").eq("normalized_email", normalizeEmail(email)).limit(1),
          );
          return found.length > 0;
        }),

      reasonsByNormalizedEmails: (emails) =>
        run("suppressions.reasonsByNormalizedEmails", async () => {
          const wanted = [...new Set(emails.map((e) => normalizeEmail(e)).filter((e) => e !== ""))];
          const out = new Map<string, Set<SuppressionReason>>();
          for (const chunk of chunksOf(wanted, IN_CHUNK)) {
            const found = await rows(
              "suppressions.reasonsByNormalizedEmails",
              SuppressionReasonRow,
              client.from("outbound_suppressions").select("normalized_email, reason").in("normalized_email", chunk),
            );
            for (const r of found) {
              const key = normalizeEmail(r.normalized_email);
              if (!wanted.includes(key)) continue;
              const set = out.get(key) ?? new Set<SuppressionReason>();
              set.add(r.reason);
              out.set(key, set);
            }
          }
          return new Map([...out].map(([k, v]) => [k, [...v]]));
        }),

      count: () =>
        run("suppressions.count", async () => {
          const result = await exec(
            "suppressions.count",
            client.from("outbound_suppressions").select("id", { count: "exact", head: true }),
          );
          if (typeof result.count !== "number") {
            throw new DbError("malformed_response", "suppressions.count", {}, "No count in the response.");
          }
          return result.count;
        }),

      missingIds: (ids) =>
        run("suppressions.missingIds", async () => {
          const wanted = [...new Set(ids)];
          const queryable = wanted.filter(isUuid);
          const present = new Set<string>();
          for (let i = 0; i < queryable.length; i += ID_CHUNK) {
            const chunk = queryable.slice(i, i + ID_CHUNK);
            const found = await rows(
              "suppressions.missingIds",
              IdRow,
              client.from("outbound_suppressions").select("id").in("id", chunk),
            );
            for (const row of found) present.add(row.id.toLowerCase());
          }
          return wanted.filter((id) => !present.has(id.toLowerCase())).sort();
        }),
    },

    // INV-28 clause 5. No slug, no row values in or out: see the interface.
    opsSigninFailures: {
      countSince: (since) =>
        run("opsSigninFailures.countSince", async () => {
          const op = "opsSigninFailures.countSince";
          if (!isValidInstant(since)) throw new DbError("invalid_request", op, {}, "since is not a valid instant.");
          const result = await exec(
            op,
            client
              .from(OPS_SIGNIN_FAILURES_TABLE)
              .select("id", { count: "exact", head: true })
              .gte("failed_at", since.toISOString()),
          );
          // A missing count is a failure, never zero: zero would admit a guess.
          if (typeof result.count !== "number") throw new DbError("malformed_response", op, {}, "No count in the response.");
          return result.count;
        }),

      insert: () =>
        run("opsSigninFailures.insert", async () => {
          // An empty object: PostgREST inserts one row of column defaults.
          // No Prefer resolution, so `resilientFetch` sends it exactly once.
          await exec("opsSigninFailures.insert", client.from(OPS_SIGNIN_FAILURES_TABLE).insert({}));
        }),

      deleteExpired: () =>
        run("opsSigninFailures.deleteExpired", async () => {
          await exec(
            "opsSigninFailures.deleteExpired",
            client.from(OPS_SIGNIN_FAILURES_TABLE).delete().lt("failed_at", opsSigninFailureHorizon(now()).toISOString()),
          );
        }),
    },

    // 0015, INV-28 ruling 2026-09-27. Not tenant data: a digest and a time.
    magicLinkUses: {
      consume: (tokenHash, expiresAt) =>
        run("magicLinkUses.consume", async () => {
          const op = "magicLinkUses.consume";
          // Never quote either value: the digest is not a credential, but it
          // is the key of one, and a log line is forever.
          if (typeof tokenHash !== "string" || !SHA256_HEX.test(tokenHash)) {
            throw new DbError("invalid_request", op, {}, "tokenHash is not 64 lowercase hex characters.");
          }
          if (!isInstantString(expiresAt)) {
            throw new DbError("invalid_request", op, {}, "expiresAt is not a valid instant.");
          }
          // INSERT ... ON CONFLICT (token_hash) DO NOTHING RETURNING token_hash,
          // one statement, so the primary key decides a race: the row comes
          // back only to the call that inserted it. 0015 grants service_role
          // insert and select, which is all this needs (no update: DO NOTHING
          // never updates). `resolution=ignore-duplicates` makes the POST
          // repeat safe, so the client may retry a 429 or 5xx; a retry whose
          // first attempt landed finds the row and answers false. That is the
          // fail-closed direction: a lost answer can cost one sign-in, never
          // grant two.
          const inserted = await rows(
            op,
            MagicLinkUseRaw,
            client
              .from(MAGIC_LINK_USES_TABLE)
              .upsert({ token_hash: tokenHash, expires_at: new Date(expiresAt).toISOString() }, { onConflict: "token_hash", ignoreDuplicates: true })
              .select("token_hash"),
          );
          if (inserted.length > 1 || (inserted[0] !== undefined && inserted[0].token_hash !== tokenHash)) {
            throw new DbError("malformed_response", op, {}, "The insert returned a row that is not this token's.");
          }
          return inserted.length === 1;
        }),

      // 0068: the one delete 0015 left owed. Expired rows only, counted.
      deleteExpired: (at) =>
        run("magicLinkUses.deleteExpired", async () => {
          const op = "magicLinkUses.deleteExpired";
          if (!isInstantString(at)) throw new DbError("invalid_request", op, {}, "now is not a valid instant.");
          const result = await exec(
            op,
            client.from(MAGIC_LINK_USES_TABLE).delete({ count: "exact" }).lte("expires_at", new Date(at).toISOString()),
          );
          const count = (result as { count?: unknown }).count;
          if (typeof count !== "number" || !Number.isInteger(count) || count < 0) {
            throw new DbError("malformed_response", op, {}, "No count in the response.");
          }
          return count;
        }),
    },

    // 0019, ADR-0014 condition 2, INV-10. The function deletes, behind its
    // own trigger; this only calls it. A dry run goes as GET, which PostgREST
    // runs in a READ ONLY transaction, so the database itself refuses any
    // write a dry run might attempt, and a GET is repeat safe for the fetch
    // layer's retry. An execute is one POST, never retried (a repeat after a
    // landed run would purge the next batch): after a lost answer the caller
    // runs a dry run to see what remains.
    previewPurge: {
      run: (args) =>
        run("previewPurge.run", async () => {
          const op = "previewPurge.run";
          const { execute, limit } = previewPurgeArgs(op, args);
          const params = { p_execute: execute, p_limit: limit };
          const { data } = await exec(
            op,
            execute ? client.rpc(PURGE_UNCLAIMED_PREVIEWS_RPC, params) : client.rpc(PURGE_UNCLAIMED_PREVIEWS_RPC, params, { get: true }),
          );
          return previewPurgeRowsFrom(op, execute, limit, data);
        }),
    },

    // 0038, #96. The same request shape as previewPurge: a dry run is a GET
    // (read only, retry safe), an execute one POST, never retried. p_slugs is
    // omitted for the whole allowlist.
    fixturePurge: {
      run: (args) =>
        run("fixturePurge.run", async () => {
          const op = "fixturePurge.run";
          const { execute, slugs } = fixturePurgeArgs(op, args);
          const params = slugs === null ? { p_execute: execute } : { p_execute: execute, p_slugs: slugs };
          const { data } = await exec(
            op,
            execute
              ? client.rpc(PURGE_ALLOWLISTED_FIXTURES_RPC, params)
              : client.rpc(PURGE_ALLOWLISTED_FIXTURES_RPC, params, { get: true }),
          );
          return fixturePurgeRowsFrom(op, execute, data);
        }),
    },

    // 0011, ADR-0020 decision 3. Not tenant data: no slug anywhere here.
    stockPhotos: {
      insertPending: (input) =>
        run("stockPhotos.insertPending", async () => {
          const op = "stockPhotos.insertPending";
          if (input.provider !== "pexels") {
            throw new DbError("invalid_request", op, {}, "Postgres holds provider pexels only (0011); a fake record is never persisted.");
          }
          // ignore-duplicates on 0011's unique (provider, provider_photo_id,
          // pack): INSERT ... ON CONFLICT DO NOTHING, which needs only the
          // insert privilege 0011 grants. Repeat-safe, so the client retries it.
          const inserted = await rows(
            op,
            StockPhotoRaw,
            client
              .from(STOCK_PHOTOS_TABLE)
              .upsert(stockPhotoColumns(input), { onConflict: "provider,provider_photo_id,pack", ignoreDuplicates: true })
              .select(STOCK_PHOTO_COLS),
          );
          if (inserted[0]) return { inserted: true, photo: toStockPhoto(inserted[0]) };
          const existing = await stockPhotoByKey(op, input.provider, input.providerPhotoId, input.pack);
          if (!existing) throw new DbError("malformed_response", op, {}, "Insert was ignored but no row holds the key.");
          return { inserted: false, photo: existing };
        }),

      getById: (id) => run("stockPhotos.getById", () => stockPhotoById("stockPhotos.getById", id)),

      findByProviderPhoto: (provider, providerPhotoId, pack) =>
        run("stockPhotos.findByProviderPhoto", () => stockPhotoByKey("stockPhotos.findByProviderPhoto", provider, providerPhotoId, pack)),

      approve: (id, approval) =>
        run("stockPhotos.approve", () =>
          moveStockPhoto(
            "stockPhotos.approve",
            id,
            "pending",
            { status: "approved", reviewed_by: approval.reviewedBy, reviewed_at: approval.reviewedAt, review_attestation: approval.attestation },
            { reviewedBy: approval.reviewedBy, reviewedAt: approval.reviewedAt, attestation: approval.attestation },
          ),
        ),

      reject: (id, rejection) =>
        run("stockPhotos.reject", () =>
          moveStockPhoto(
            "stockPhotos.reject",
            id,
            "pending",
            { status: "rejected", reviewed_by: rejection.reviewedBy, reviewed_at: rejection.reviewedAt },
            { reviewedBy: rejection.reviewedBy, reviewedAt: rejection.reviewedAt },
          ),
        ),

      withdraw: (id, withdrawal) =>
        run("stockPhotos.withdraw", async () =>
          moveStockPhoto(
            "stockPhotos.withdraw",
            id,
            "approved",
            // The approval's who, when and attestation are not in the body:
            // every tenant row copied them, and 0011's trigger keeps them.
            // The reason code (0020, SR1) is parsed first; a non-code writes nothing.
            {
              status: "withdrawn",
              withdrawn_by: withdrawal.withdrawnBy,
              withdrawn_at: withdrawal.withdrawnAt,
              ...withdrawReasonColumn("stockPhotos.withdraw", withdrawal),
            },
            { withdrawnBy: withdrawal.withdrawnBy, withdrawnAt: withdrawal.withdrawnAt },
          ),
        ),

      listApproved: (pack, kind) =>
        run("stockPhotos.listApproved", async () => {
          const raws = await pageAll("stockPhotos.listApproved", StockPhotoRaw, (from, to) =>
            client
              .from(STOCK_PHOTOS_TABLE)
              .select(STOCK_PHOTO_COLS)
              .eq("pack", pack)
              .eq("kind", kind)
              .eq("status", "approved")
              .order("id", { ascending: true })
              .range(from, to),
          );
          return raws.map(toStockPhoto);
        }),

      listAll: () =>
        run("stockPhotos.listAll", async () => {
          const raws = await pageAll("stockPhotos.listAll", StockPhotoRaw, (from, to) =>
            client
              .from(STOCK_PHOTOS_TABLE)
              .select(STOCK_PHOTO_COLS)
              .order("pack", { ascending: true })
              .order("subject_id", { ascending: true })
              .order("created_at", { ascending: true })
              .order("id", { ascending: true })
              .range(from, to),
          );
          return raws.map(toStockPhoto);
        }),
    },

    // Tenant `media` rows with license `pexels`. Every read filters on the
    // licence, so no other media row can come back through this namespace.
    stockMedia: {
      insertFromLibrary: (slug, input) =>
        run("stockMedia.insertFromLibrary", async () => {
          const op = "stockMedia.insertFromLibrary";
          if (input.license !== "pexels") {
            throw new DbError("invalid_request", op, {}, "Postgres holds licence pexels only for stock (0011); a fake record is never persisted.");
          }
          if (input.reviewStatus !== "approved") throw new DbError("invalid_request", op, {}, "Only an approved library row is placed.");
          const tenantId = await tenantIdFor(op, slug);
          const existing = await stockMediaFor(op, tenantId, slug, input.providerPhotoId);
          if (existing) return { inserted: false, media: existing };
          try {
            // Keyed on a fresh id so a retried POST is a no-op. 0011's
            // uniqueness per (tenant, photo) is a partial index, which
            // PostgREST cannot name as a conflict target, so a concurrent
            // placement surfaces as 23505 on it and is answered by re-read.
            const inserted = await rows(
              op,
              StockMediaRaw,
              client
                .from("media")
                .upsert(stockMediaColumns(randomUUID(), tenantId, input), { onConflict: "id", ignoreDuplicates: true })
                .select(STOCK_MEDIA_COLS),
            );
            if (inserted[0]) return { inserted: true, media: toStockMedia(inserted[0], slug) };
          } catch (error) {
            if (!(error instanceof DbError && error.kind === "conflict" && error.constraint === "media_pexels_one_per_tenant")) throw error;
          }
          const settled = await stockMediaFor(op, tenantId, slug, input.providerPhotoId);
          if (!settled) throw new DbError("malformed_response", op, {}, "Insert was ignored but no row holds the key.");
          return { inserted: false, media: settled };
        }),

      listBySlug: (slug) =>
        run("stockMedia.listBySlug", async () => {
          const raws = await pageAll("stockMedia.listBySlug", StockMediaWithSlugRaw, (from, to) =>
            client
              .from("media")
              .select(`${STOCK_MEDIA_COLS}, tenants!inner(slug)`)
              .eq("tenants.slug", slug)
              .eq("license", "pexels")
              .order("created_at", { ascending: true })
              .order("id", { ascending: true })
              .range(from, to),
          );
          return raws.map((raw) => toStockMedia(raw, slug));
        }),

      // OPS ONLY (ADR-0017 fence): the P3 takedown seed, across tenants.
      listForOps: ({ stockPhotoId }) =>
        run("stockMedia.listForOps", async () => {
          if (!isUuid(stockPhotoId)) return [];
          const raws = await pageAll("stockMedia.listForOps", StockMediaOpsRaw, (from, to) =>
            client
              .from("media")
              .select("id, review_status, tenants!inner(slug)")
              .eq("stock_photo_id", stockPhotoId)
              .eq("license", "pexels")
              .order("id", { ascending: true })
              .range(from, to),
          );
          return raws
            .map((raw): StockMediaOpsRow => ({ slug: raw.tenants.slug, mediaId: raw.id, reviewStatus: raw.review_status }))
            .sort(byOpsSlug);
        }),

      markWithdrawn: (stockPhotoId) =>
        run("stockMedia.markWithdrawn", async () => {
          if (!isUuid(stockPhotoId)) return { updated: 0 };
          const updated = await rows(
            "stockMedia.markWithdrawn",
            IdRow,
            client
              .from("media")
              .update({ review_status: "withdrawn" })
              .eq("stock_photo_id", stockPhotoId)
              .eq("license", "pexels")
              .eq("review_status", "approved")
              .select("id"),
          );
          return { updated: updated.length };
        }),
    },

    photoRequests: photos.photoRequests,
    sitePhotoGrants: photos.sitePhotoGrants,
    ownerMedia: photos.ownerMedia,
    sitePhotoActions: photos.sitePhotoActions,
    factAttestations: facts.factAttestations,
    factCorrections: facts.factCorrections,
    ownerEnteredFacts: facts.ownerEnteredFacts,
    siteLeads,
    changeRequests,
    factEdits,
    tenantDomains,
    publishing,
    termsAcceptances,
    siteOffers,
    ownerGallery,
    reviewCustomers,
    commandService,
    takedownRequests,
    sitePhotoHolds,
  };
  helpersByDb.set(db, { client, run, exec, rows, one, pageAll, tenantIdFor });
  return db;
}

/** The tenant row a library photo becomes: the record copied whole, the slot and a null grant fixed here. */
function stockMediaColumns(id: string, tenantId: string, input: StockMediaInsert): Record<string, unknown> {
  return {
    id,
    tenant_id: tenantId,
    storage_path: input.storagePath,
    alt_text: input.altText,
    license: input.license,
    attribution: input.attribution,
    slot: STOCK_MEDIA_SLOT,
    stock_photo_id: input.stockPhotoId,
    provider_photo_id: input.providerPhotoId,
    provider_page_url: input.providerPageUrl,
    photographer_name: input.photographerName,
    photographer_url: input.photographerUrl,
    license_name: input.licenseName,
    terms_url: input.termsUrl,
    terms_version: input.termsVersion,
    terms_read_on: input.termsReadOn,
    retrieved_at: input.retrievedAt,
    source_url: input.sourceUrl,
    source_sha256: input.sourceSha256,
    review_status: "approved",
    reviewed_at: input.reviewedAt,
    reviewed_by: input.reviewedBy,
    consent_grant_id: null,
  };
}

function generationColumns(output: GenerationOutput): Record<string, unknown> {
  const columns: Record<string, unknown> = {
    plan_json: output.planJson,
    channel: output.channel,
    gen_cost_usd: output.costUsd,
    gen_ms: Math.round(output.ms),
    started_at: output.startedAt,
    finished_at: output.finishedAt,
    qa_report: output.qaReport,
  };
  if (output.theme !== undefined) columns["theme"] = output.theme;
  return columns;
}
