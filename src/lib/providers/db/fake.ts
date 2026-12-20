/**
 * The in-memory database, for every unit test. Implements `Db` with Maps.
 *
 * Parity with `postgresDb` where it matters to a caller:
 *   - the same idempotency (`inserted: false`, `appended: false` on a repeat,
 *     never an error), the same `not_found` cases, the same tenant scoping
 *     (a site id from another tenant matches nothing);
 *   - the same first-ready-wins rule for sites, from the shared `rules.ts`;
 *   - the same ops sign-in failure window and boundaries (`countSince`
 *     counts a row exactly at `since`, `deleteExpired` keeps a row exactly
 *     on the 24 hour horizon), from the shared `rules.ts`;
 *   - the same `DbError` kinds, codes and constraint names for the schema
 *     rules it mirrors: slug shape, unique slug, the no-gbp_live proof CHECK,
 *     the suppression address/reason/source CHECKs, the subscription CHECKs,
 *     unique account email, and the session and subscription foreign keys;
 *   - the stock library's rules (0011): pending-only inserts idempotent by
 *     (provider, photo, pack), the three review moves with `not_found` and
 *     `conflict` exactly where postgres raises them, tenant rows idempotent
 *     by (tenant, photo), the named `stock_photos` and `media_pexels_provenance`
 *     CHECKs, and the takedown flip. One deliberate difference: provider and
 *     licence `fake` are held here, under test, and nowhere else (ADR-0020
 *     decision 4); postgres refuses them before any request;
 *   - the owner photo tables' rules (0012), in `photos-fake.ts`, which lists
 *     them;
 *   - timestamps normalized to `toISOString()` form, as postgres returns them;
 *   - every returned object is a copy, so a caller mutating a result cannot
 *     reach into the store, just as it cannot reach into a database.
 *
 * Not parity, and not proof (ADR-0017 test posture): no triggers, no RLS, no
 * concurrency, and only the CHECKs listed above. The scratch-Postgres
 * integration tests are where constraints are proven.
 */

import { randomUUID } from "node:crypto";
import { isStateCode } from "@/lib/geo/us-states";
import { normalizeEmail } from "../outbound/normalize";
import { DbError } from "./errors";
import { withdrawReasonColumn } from "./stock-withdraw-reason";
import { previewPurgeArgs } from "./preview-purge";
import { SETTLE_EXCEPTION, fixturePurgeArgs, fixtureSlugRefusal, FIXTURE_PURGE_ALLOWLIST } from "./fixture-purge";
import { fakePhotoTables, type FakeActionLogSeed } from "./photos-fake";
import { fakeFactConfirmTables } from "./fact-confirm-fake";
import { fakeSiteLeads } from "./site-leads-fake";
import { fakeChangeRequests } from "./change-requests-fake";
import { fakeFactEdits } from "./fact-edits-fake";
import { fakeSiteOffers } from "./site-offers-fake";
import { fakeOwnerGallery } from "./owner-gallery-fake";
import { fakeReviewCustomers } from "./review-customers-fake";
import { fakeCommandService } from "./command-service-fake";
import { fakeTakedownRequests } from "./takedown-requests-fake";
import { inMemorySitePhotoHolds } from "./site-photo-holds";
import { fakeTenantDomains } from "./tenant-domains-fake";
import { fakePublishing } from "./publishing-fake";
import { fakeTermsAcceptances } from "./terms-acceptances-fake";
import {
  CALENDAR_DATE,
  MEDIA_STOCK_STORAGE_PATTERN,
  PEXELS_IMAGE_PREFIX,
  PEXELS_LICENSE_NAMES,
  PEXELS_PAGE_PREFIX,
  PEXELS_TERMS_URL,
  SHA256_HEX,
  SLUG_PATTERN,
  STOCK_PACK_PATTERN,
  STOCK_SUBJECT_PATTERN,
  SUBSCRIPTION_STATE_SET,
  SUPPRESSION_REASON_SET,
  SUPPRESSION_SOURCE_PATTERN,
  TENANT_STATUS_SET,
  TIER_SET,
  byOpsSlug,
  deriveGeneration,
  isInstantString,
  isUuid,
  isValidInstant,
  nonBlank,
  opsSigninFailureHorizon,
  pickLatestFailure,
  pickReady,
  previewProofPasses,
  promoteOutputProblem,
  RECEIPT_ROW,
  receiptRowProblem,
  regenerateDiscardError,
  regenerateDiscardProblem,
  stockActorProblem,
  stockFloorsPass,
  stockStorageUnderOwnId,
  subscriptionLiveProblem,
  suppressionEmailPasses,
} from "./rules";
import {
  CUSTOMER_SUBSCRIPTION_STATES,
  OWNED_SLUGS_LIMIT,
  PROMOTE_FAILURE_CHANNEL,
  REGENERATE_DISCARD_CHANNEL,
  FACT_DRAFT_CHANNEL,
  STOCK_MEDIA_SLOT,
  type RetentionPurgeCounts,
  type AccountInsert,
  type AccountRow,
  type Db,
  type GenerationFailure,
  type GenerationOutput,
  type GenerationStart,
  type InterestInsert,
  type InterestRow,
  type Jsonb,
  type ReceiptRow,
  type RegenerateDiscard,
  type ServedSiteRow,
  type SessionRow,
  type SitePromoteResult,
  type SiteRow,
  type SiteStatus,
  type SiteSummary,
  type StockMediaInsert,
  type StockMediaRow,
  type StockPhotoInsert,
  type StockPhotoRow,
  type StockPhotoStatus,
  type StoredSiteRow,
  type SubscriptionFields,
  type SubscriptionRow,
  type SuppressionInsert,
  type SuppressionReason,
  type TenantInsert,
  type TenantLifecyclePatch,
  type TenantOpsRow,
  type TenantPreviewPatch,
  type TenantRow,
  type TradeIntakeInsert,
  type TradeIntakeRow,
} from "./types";

/** The id the fake gives "The North" unless a seed says otherwise. */
export const FAKE_NORTH_ORG_ID = "00000000-0000-4000-8000-000000000001";
export const NORTH_ORG_NAME = "The North";

const PURGE_DAYS = 90;

type SiteSeed =
  | { readonly slug: string; readonly output: GenerationOutput }
  | { readonly slug: string; readonly failure: GenerationFailure }
  | { readonly slug: string; readonly generating: GenerationStart };

type SubscriptionSeed = { readonly slug: string } & Partial<SubscriptionFields> & {
    readonly processedEventKeys?: readonly string[];
    readonly receipts?: readonly ReceiptRow[];
  };

export interface FakeDbSeed {
  /** Replaces the default single "The North" organization when given. */
  readonly organizations?: ReadonlyArray<{ readonly id?: string; readonly name: string }>;
  /** `orgId` defaults to The North's. Lifecycle fields may be seeded directly. */
  readonly tenants?: ReadonlyArray<Omit<TenantInsert, "orgId"> & { readonly orgId?: string } & TenantLifecyclePatch>;
  readonly sites?: readonly SiteSeed[];
  readonly subscriptions?: readonly SubscriptionSeed[];
  readonly accounts?: readonly AccountInsert[];
  readonly sessions?: readonly SessionRow[];
  readonly interest?: readonly InterestInsert[];
  readonly tradeIntake?: readonly TradeIntakeInsert[];
  readonly suppressions?: readonly SuppressionInsert[];
  /**
   * Gate-state rows by `failed_at`, for tests of INV-28 clause 4's cap and
   * window. Seeding is a test affordance on the fake only; the interface
   * still has exactly three methods and no way to write a chosen time.
   */
  readonly opsSigninFailures?: ReadonlyArray<{ readonly failedAt: string }>;
  /**
   * `action_log` rows of any class in `ACTION_LOG_CLASSES`, applied after the
   * tenants, for the W2 contract (INV-28 wave 3): the unnotified ops read must
   * list every class, and no writer of a class other than site_photos exists
   * yet. Seeding is a test affordance on the fake only; `Db` still writes
   * action_log through `sitePhotoActions.insert` alone.
   */
  readonly actionLog?: readonly FakeActionLogSeed[];
}

export interface FakeDbOptions {
  readonly seed?: FakeDbSeed;
  readonly now?: () => Date;
  /**
   * Issue #39: tables whose DELETE grant is missing, as before 0034 is
   * applied. Their `canDelete` answers false and a purge raises 42501.
   */
  readonly deleteRevoked?: ReadonlyArray<"interest" | "tradeIntake">;
}

export interface FakeDb extends Db {
  readonly kind: "fake";
  /** Row counts per table, for assertions that nothing else was written. */
  counts(): Record<
    | "organizations"
    | "tenants"
    | "sites"
    | "sitePages"
    | "subscriptions"
    | "accounts"
    | "sessions"
    | "interest"
    | "tradeIntake"
    | "suppressions"
    | "opsSigninFailures"
    | "stockPhotos"
    | "stockMedia"
    | "photoRequests"
    | "sitePhotoGrants"
    | "ownerMedia"
    | "sitePhotoActions"
    | "magicLinkUses"
    | "factAttestations"
    | "factCorrections"
    | "siteLeads"
    | "changeRequests"
    | "factEdits"
    | "tenantDomains"
    | "publishing"
    | "siteOffers"
    | "ownerGallery"
    | "reviewCustomers"
    | "commandService"
    | "takedownRequests"
    | "sitePhotoHolds",
    number
  >;
  /**
   * Test hook for 0025's state columns, which no `siteLeads` method writes
   * yet: marks this tenant's requests received at `receivedAt` as not a
   * request, or notified. Returns rows changed.
   */
  siteLeadState(slug: string, receivedAt: Date, state: { notRequest?: boolean; notified?: boolean }): number;
  /**
   * Issue #298 test hook: the next `subscriptions.writeIfCurrent` that stores
   * its row loses its answer. `no_match` is what the real client's retry then
   * gets (the version has moved, so no row matches: `written: false`);
   * `error` is the call throwing once its attempts are spent. `after` runs
   * between the commit and the lost answer.
   */
  loseNextSubscriptionWriteResponse(mode: "no_match" | "error", after?: () => Promise<void>): void;
  /** Test hook for `tenants.place_id`, which no method writes: the Place ID `reviewCustomers.placeIdOf` reads (0042). */
  setTenantPlaceId(slug: string, placeId: string | null): void;
}

interface SiteRecord {
  id: string;
  tenantId: string;
  version: number;
  status: SiteStatus;
  planJson: Jsonb;
  theme: Jsonb;
  channel: string | null;
  costUsd: number | null;
  ms: number | null;
  startedAt: string | null;
  finishedAt: string | null;
  qaReport: Jsonb | null;
  lastError: string | null;
  createdAt: string;
}

interface PageRecord {
  path: string;
  title: string;
  meta: Jsonb;
  sections: Jsonb;
  renderedHtml: string | null;
}

interface SubscriptionRecord extends SubscriptionFields {
  tenantId: string;
  processedEventKeys: string[];
  receipts: ReceiptRow[];
  updatedAt: string;
}

interface SuppressionRecord {
  id: string;
  normalizedEmail: string;
  reason: SuppressionReason;
  source: string;
  occurredAt: string;
}

const clone = <T>(value: T): T => structuredClone(value);

/** INV-10's retention floor, 0019's `interval '90 days'`. */
const PREVIEW_PURGE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

function stamp(op: string, value: string): string {
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) throw new DbError("constraint", op, { code: "22007" }, "Not a timestamp.");
  return new Date(time).toISOString();
}

const stampOrNull = (op: string, value: string | null | undefined): string | null =>
  value === null || value === undefined ? null : stamp(op, value);

/** Raises what Postgres would. 22P02 (a bad enum or uuid literal) names no constraint there, so none here. */
function check(ok: boolean, op: string, constraint: string, code = "23514"): void {
  if (ok) return;
  const named = code === "22P02" ? null : constraint;
  throw new DbError(code === "23505" ? "conflict" : "constraint", op, { code, constraint: named });
}

export function fakeDb(options: FakeDbOptions = {}): FakeDb {
  const now = options.now ?? (() => new Date());

  const organizations = new Map<string, { id: string; name: string; createdAt: string }>();
  const tenants = new Map<string, TenantRow>(); // by slug
  const sites = new Map<string, SiteRecord>(); // by id
  const pages = new Map<string, Map<string, PageRecord>>(); // by site id, then path
  const subscriptions = new Map<string, SubscriptionRecord>(); // by tenant id
  let lostWrite: { mode: "no_match" | "error"; after: (() => Promise<void>) | undefined } | null = null;
  const accounts = new Map<string, AccountRow>();
  const sessions = new Map<string, SessionRow>();
  const interest = new Map<string, InterestRow>();
  const tradeIntake = new Map<string, TradeIntakeRow>();
  const suppressions = new Map<string, SuppressionRecord>();
  // ops_signin_failures: identity id and failed_at, the two columns 0009 has.
  const opsSigninFailures: Array<{ readonly id: number; readonly failedAt: number }> = [];
  let opsSigninFailureId = 0;
  // magic_link_uses (0015): token digest to expiry. No update, no delete.
  const magicLinkUses = new Map<string, { readonly expiresAt: string; readonly usedAt: string }>();
  const stockPhotos = new Map<string, StockPhotoRow>(); // by id
  // Tenant media rows with license pexels (or fake, here only), by id. The
  // slug is derived on read, so a row never carries a stale one.
  const stockMedia = new Map<string, Omit<StockMediaRow, "slug">>();

  const deleteRevoked = new Set(options.deleteRevoked ?? []);

  // ------------------------------------------------------------- helpers

  /** Issue #39, the same rule as the postgres adapter (`RetentionPurgeCounts`). */
  function purgeRequests(
    op: string,
    table: "interest" | "tradeIntake",
    store: Map<string, { readonly email: string; readonly submittedAt: string }>,
    cutoff: string,
  ): RetentionPurgeCounts {
    if (deleteRevoked.has(table)) throw new DbError("refused", op, { code: "42501" });
    const before = new Date(stamp(op, cutoff)).getTime();
    const customers = new Set<string>();
    for (const sub of subscriptions.values()) {
      if (sub.ownerEmail !== null && CUSTOMER_SUBSCRIPTION_STATES.includes(sub.state)) customers.add(normalizeEmail(sub.ownerEmail));
    }
    let deleted = 0;
    let kept = 0;
    for (const [id, row] of [...store]) {
      if (new Date(row.submittedAt).getTime() >= before) continue;
      if (customers.has(normalizeEmail(row.email))) {
        kept += 1;
        continue;
      }
      store.delete(id);
      deleted += 1;
    }
    return { deleted, kept };
  }

  function tenantOrThrow(op: string, slug: string): TenantRow {
    const tenant = tenants.get(slug);
    if (!tenant) throw new DbError("not_found", op, {}, "No tenant for that slug.");
    return tenant;
  }

  function slugOf(tenantId: string): string {
    for (const tenant of tenants.values()) if (tenant.id === tenantId) return tenant.slug;
    return "";
  }

  function siteRow(record: SiteRecord): SiteRow {
    return clone({
      id: record.id,
      tenantId: record.tenantId,
      slug: slugOf(record.tenantId),
      version: record.version,
      status: record.status,
      channel: record.channel,
      costUsd: record.costUsd,
      ms: record.ms,
      startedAt: record.startedAt,
      finishedAt: record.finishedAt,
      qaReport: record.qaReport,
      lastError: record.lastError,
      createdAt: record.createdAt,
    });
  }

  function sitesOf(tenantId: string): SiteRecord[] {
    return [...sites.values()].filter((s) => s.tenantId === tenantId);
  }

  function subscriptionRow(record: SubscriptionRecord): SubscriptionRow {
    return clone({ ...record, slug: slugOf(record.tenantId) });
  }

  // -------------------------------------------------------- core writes

  function insertOrganization(name: string, id: string = randomUUID()): void {
    organizations.set(id, { id, name, createdAt: now().toISOString() });
  }

  function insertTenant(op: string, input: TenantInsert & TenantLifecyclePatch): { inserted: boolean; tenant: TenantRow } {
    const existing = tenants.get(input.slug);
    if (existing) return { inserted: false, tenant: clone(existing) };
    check(SLUG_PATTERN.test(input.slug), op, "tenants_slug_check");
    check(organizations.has(input.orgId), op, "tenants_org_id_fkey", "23503");
    check(previewProofPasses(input.previewProof), op, "tenants_preview_proof_no_gbp_live");
    const status = input.status ?? "preview";
    check(TENANT_STATUS_SET.has(status), op, "tenant_status", "22P02");
    const at = now();
    const tenant: TenantRow = {
      id: randomUUID(),
      orgId: input.orgId,
      slug: input.slug,
      status,
      businessName: input.businessName ?? null,
      city: input.city ?? null,
      vertical: input.vertical ?? null,
      previewFacts: clone(input.previewFacts ?? null),
      previewProof: clone(input.previewProof ?? null),
      presentationSeed: input.presentationSeed ?? null,
      previewSentAt: null,
      repliedAt: null,
      purgeAfter: input.purgeAfter
        ? stamp(op, input.purgeAfter)
        : new Date(at.getTime() + PURGE_DAYS * 86_400_000).toISOString(),
      leadId: input.leadId ?? null,
      ownerEmail: input.ownerEmail ?? null,
      ownerName: input.ownerName ?? null,
      customDomain: null,
      createdAt: at.toISOString(),
      publishedAt: stampOrNull(op, input.publishedAt),
      closedAt: stampOrNull(op, input.closedAt),
    };
    tenants.set(tenant.slug, tenant);
    return { inserted: true, tenant: clone(tenant) };
  }

  function patchTenant(op: string, slug: string, patch: TenantPreviewPatch | TenantLifecyclePatch): TenantRow {
    const current = tenantOrThrow(op, slug);
    const next: Record<string, unknown> = { ...current };
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      next[key] = clone(value);
    }
    const updated = next as unknown as TenantRow;
    check(previewProofPasses(updated.previewProof), op, "tenants_preview_proof_no_gbp_live");
    check(TENANT_STATUS_SET.has(updated.status), op, "tenant_status", "22P02");
    const normalized: TenantRow = {
      ...updated,
      previewSentAt: stampOrNull(op, updated.previewSentAt),
      repliedAt: stampOrNull(op, updated.repliedAt),
      purgeAfter: stamp(op, updated.purgeAfter),
      publishedAt: stampOrNull(op, updated.publishedAt),
      closedAt: stampOrNull(op, updated.closedAt),
    };
    tenants.set(slug, normalized);
    return clone(normalized);
  }

  function begin(op: string, tenantId: string, start: GenerationStart): SiteRecord {
    const version = sitesOf(tenantId).reduce((max, s) => Math.max(max, s.version), 0) + 1;
    const record: SiteRecord = {
      id: randomUUID(),
      tenantId,
      version,
      status: "generating",
      planJson: {},
      theme: {},
      channel: start.channel ?? null,
      costUsd: null,
      ms: null,
      startedAt: stamp(op, start.startedAt),
      finishedAt: null,
      qaReport: null,
      lastError: null,
      createdAt: now().toISOString(),
    };
    sites.set(record.id, record);
    return record;
  }

  function applyOutput(op: string, record: SiteRecord, output: GenerationOutput): void {
    record.planJson = clone(output.planJson);
    if (output.theme !== undefined) record.theme = clone(output.theme);
    record.channel = output.channel;
    record.costUsd = output.costUsd;
    record.ms = Math.round(output.ms);
    record.startedAt = stamp(op, output.startedAt);
    record.finishedAt = stamp(op, output.finishedAt);
    record.qaReport = clone(output.qaReport);
  }

  function complete(op: string, tenant: TenantRow, siteId: string, output: GenerationOutput): { inserted: boolean; site: SiteRow } {
    const mine = sites.get(siteId);
    if (!mine || mine.tenantId !== tenant.id) {
      throw new DbError("not_found", op, {}, "No generating site with that id for that tenant.");
    }
    if (mine.status === "ready") return { inserted: true, site: siteRow(mine) };
    const served = pickReady(sitesOf(tenant.id));
    if (mine.status === "superseded" && served) return { inserted: false, site: siteRow(served) };
    if (mine.status !== "generating") throw new DbError("not_found", op, {}, "That site is not generating.");

    if (served && served.id !== siteId) {
      applyOutput(op, mine, output);
      mine.status = "superseded";
      return { inserted: false, site: siteRow(served) };
    }

    const paths = new Map<string, PageRecord>();
    for (const page of output.pages) {
      check(!paths.has(page.path), op, "site_pages_site_id_path_key", "23505");
      paths.set(page.path, {
        path: page.path,
        title: page.title,
        meta: clone(page.meta ?? {}),
        sections: clone(page.sections),
        renderedHtml: page.renderedHtml,
      });
    }
    pages.set(siteId, paths);
    applyOutput(op, mine, output);
    mine.status = "ready";
    return { inserted: true, site: siteRow(mine) };
  }

  function pagesOf(siteId: string): StoredSiteRow["pages"] {
    return [...(pages.get(siteId)?.values() ?? [])]
      .map((page) => clone(page))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  /**
   * 0013's `promote_site`, as one synchronous block: no await between the
   * compare, the supersede and the new ready row, so no caller can observe
   * the tenant with zero ready rows, as in the function's one transaction.
   * The same refusals in the same order as the adapter meets them: unknown
   * slug, a replaces that is not a uuid (stale), the payload (22023), then
   * the compare and set (stale unless exactly one ready row and it is
   * `replaces`).
   */
  function promoteSite(slug: string, replaces: string, output: GenerationOutput): SitePromoteResult {
    const op = "sites.promote";
    const tenant = tenantOrThrow(op, slug);
    const stale = (): SitePromoteResult => {
      const served = pickReady(sitesOf(tenant.id));
      return { outcome: "stale", served: served ? siteRow(served) : null };
    };
    if (!isUuid(replaces)) return stale();
    const problem = promoteOutputProblem(output);
    if (problem) throw new DbError("invalid_request", op, { code: "22023" }, problem);
    const ready = sitesOf(tenant.id).filter((s) => s.status === "ready");
    if (ready.length !== 1 || ready[0]!.id !== replaces) return stale();

    ready[0]!.status = "superseded";
    const record: SiteRecord = {
      id: randomUUID(),
      tenantId: tenant.id,
      version: sitesOf(tenant.id).reduce((max, s) => Math.max(max, s.version), 0) + 1,
      status: "ready",
      planJson: {},
      theme: {},
      channel: null,
      costUsd: null,
      ms: null,
      startedAt: null,
      finishedAt: null,
      qaReport: null,
      lastError: null,
      createdAt: now().toISOString(),
    };
    applyOutput(op, record, output);
    const paths = new Map<string, PageRecord>();
    for (const page of output.pages) {
      paths.set(page.path, {
        path: page.path,
        title: page.title,
        meta: clone(page.meta ?? {}),
        sections: clone(page.sections),
        renderedHtml: page.renderedHtml,
      });
    }
    sites.set(record.id, record);
    pages.set(record.id, paths);
    return { outcome: "promoted", site: siteRow(record) };
  }

  /**
   * Supersede the tenant's `qa_failed` rows (types.ts, `supersedeFailed`).
   * Synchronous over the map, so there is no interleaving to guard: a row is
   * moved at most once, the fake's mirror of the adapter's `(tenant_id, status
   * = 'qa_failed')` compare-and-set. An unknown slug is a no-op. Never a delete,
   * and never a `ready` row (ADR-0023 decision 8).
   */
  function supersedeFailedRows(slug: string): { superseded: boolean } {
    const tenant = tenants.get(slug);
    if (!tenant) return { superseded: false };
    let superseded = false;
    for (const site of sitesOf(tenant.id)) {
      if (site.status !== "qa_failed") continue;
      site.status = "superseded";
      superseded = true;
    }
    return { superseded };
  }

  /**
   * A marked row: born `superseded` at the tenant's next version, no pages,
   * never served, never read as a failure, never generating. The one
   * mechanism behind both marks, `promote_failed` and `regenerate_discarded`.
   */
  function insertMarkedRow(
    tenant: TenantRow,
    row: Pick<SiteRecord, "planJson" | "channel" | "costUsd" | "ms" | "startedAt" | "finishedAt" | "qaReport" | "lastError">,
  ): SiteRecord {
    const record: SiteRecord = {
      id: randomUUID(),
      tenantId: tenant.id,
      version: sitesOf(tenant.id).reduce((max, s) => Math.max(max, s.version), 0) + 1,
      status: "superseded",
      theme: {},
      createdAt: now().toISOString(),
      ...row,
    };
    sites.set(record.id, record);
    return record;
  }

  /** The marked row (types.ts `recordPromoteFailure`): born superseded, channel `promote_failed`, no pages. */
  function recordPromoteFailure(slug: string, failure: GenerationFailure): void {
    const op = "sites.recordPromoteFailure";
    const at = stamp(op, failure.at);
    const tenant = tenantOrThrow(op, slug);
    insertMarkedRow(tenant, {
      planJson: clone(failure.planJson ?? {}),
      channel: PROMOTE_FAILURE_CHANNEL,
      costUsd: null,
      ms: null,
      startedAt: failure.startedAt !== undefined ? stamp(op, failure.startedAt) : at,
      finishedAt: at,
      qaReport: clone(failure.qaReport ?? null),
      lastError: failure.error,
    });
  }

  /**
   * The second mark (types.ts `recordRegenerateDiscard`, ADR-0023 decision 4):
   * channel `regenerate_discarded`, the reason in `last_error`, the spend in
   * cost and ms. The same refusals in the same order as the adapter: unknown
   * slug, then the payload (22023).
   */
  function recordRegenerateDiscard(slug: string, discard: RegenerateDiscard): SiteRow {
    const op = "sites.recordRegenerateDiscard";
    const tenant = tenantOrThrow(op, slug);
    const problem = regenerateDiscardProblem(discard);
    if (problem) throw new DbError("invalid_request", op, { code: "22023" }, problem);
    const record = insertMarkedRow(tenant, {
      planJson: clone(discard.planJson ?? {}),
      channel: REGENERATE_DISCARD_CHANNEL,
      costUsd: discard.costUsd,
      ms: Math.round(discard.ms),
      startedAt: stamp(op, discard.startedAt),
      finishedAt: stamp(op, discard.finishedAt),
      qaReport: clone(discard.qaReport ?? null),
      lastError: regenerateDiscardError(discard),
    });
    return siteRow(record);
  }

  /** The third mark (types.ts `recordDraft`, ADR-0041): born superseded, channel `fact_edit_draft`, with its pages. */
  function recordDraft(slug: string, output: GenerationOutput): SiteRow {
    const op = "sites.recordDraft";
    const tenant = tenantOrThrow(op, slug);
    const problem = promoteOutputProblem(output);
    if (problem) throw new DbError("invalid_request", op, { code: "22023" }, problem);
    const record = insertMarkedRow(tenant, {
      planJson: {},
      channel: null,
      costUsd: null,
      ms: null,
      startedAt: null,
      finishedAt: null,
      qaReport: null,
      lastError: null,
    });
    applyOutput(op, record, output);
    record.channel = FACT_DRAFT_CHANNEL;
    const paths = new Map<string, PageRecord>();
    for (const page of output.pages) {
      paths.set(page.path, {
        path: page.path,
        title: page.title,
        meta: clone(page.meta ?? {}),
        sections: clone(page.sections),
        renderedHtml: page.renderedHtml,
      });
    }
    pages.set(record.id, paths);
    return siteRow(record);
  }

  function fail(op: string, tenant: TenantRow, siteId: string, failure: GenerationFailure): SiteRow {
    const record = sites.get(siteId);
    if (!record || record.tenantId !== tenant.id) {
      throw new DbError("not_found", op, {}, "No generating site with that id for that tenant.");
    }
    if (record.status === "qa_failed") return siteRow(record);
    if (record.status !== "generating") throw new DbError("not_found", op, {}, "That site is not generating.");
    record.status = "qa_failed";
    record.lastError = failure.error;
    record.finishedAt = stamp(op, failure.at);
    record.qaReport = clone(failure.qaReport ?? null);
    if (failure.planJson !== undefined) record.planJson = clone(failure.planJson);
    if (failure.channel !== undefined) record.channel = failure.channel;
    if (failure.startedAt !== undefined) record.startedAt = stamp(op, failure.startedAt);
    if (failure.costUsd !== undefined) record.costUsd = failure.costUsd;
    if (failure.ms !== undefined) record.ms = Math.round(failure.ms);
    return siteRow(record);
  }

  function checkSubscriptionFields(op: string, fields: SubscriptionFields): void {
    check(SUBSCRIPTION_STATE_SET.has(fields.state), op, "subscriptions_state_check");
    check(fields.tier === null || TIER_SET.has(fields.tier), op, "subscriptions_tier_check");
    check(
      fields.billingAnchorDay === null || (Number.isInteger(fields.billingAnchorDay) && fields.billingAnchorDay >= 1 && fields.billingAnchorDay <= 28),
      op,
      "subscriptions_billing_anchor_day_check",
    );
    check(fields.accountId === null || accounts.has(fields.accountId), op, "subscriptions_account_id_fkey", "23503");
    // 0018's column is a nullable boolean with no default; the postgres
    // adapter refuses a missing flag before the write, and so does this.
    const liveProblem = subscriptionLiveProblem((fields as { live?: unknown }).live);
    if (liveProblem) throw new DbError("invalid_request", op, {}, liveProblem);
  }

  function normalizeFields(op: string, fields: SubscriptionFields): SubscriptionFields {
    return {
      ...fields,
      claimedAt: stampOrNull(op, fields.claimedAt),
      startedAt: stampOrNull(op, fields.startedAt),
      currentPeriodEnd: stampOrNull(op, fields.currentPeriodEnd),
      canceledAt: stampOrNull(op, fields.canceledAt),
      publishedAt: stampOrNull(op, fields.publishedAt),
    };
  }

  function nextUpdatedAt(previous: string | null): string {
    const floor = previous ? new Date(previous).getTime() + 1 : 0;
    return new Date(Math.max(now().getTime(), floor)).toISOString();
  }

  function upsertSubscription(op: string, slug: string, fields: SubscriptionFields): SubscriptionRow {
    const tenant = tenantOrThrow(op, slug);
    checkSubscriptionFields(op, fields);
    const existing = subscriptions.get(tenant.id);
    const record: SubscriptionRecord = {
      ...normalizeFields(op, fields),
      tenantId: tenant.id,
      processedEventKeys: existing?.processedEventKeys ?? [],
      receipts: existing?.receipts ?? [],
      updatedAt: nextUpdatedAt(existing?.updatedAt ?? null),
    };
    subscriptions.set(tenant.id, record);
    return subscriptionRow(record);
  }

  /** The postgres adapter's write check, on the same shared schema: the parsed row, or `invalid_request` before anything is kept. */
  function storableReceipt(op: string, receipt: ReceiptRow): ReceiptRow {
    const parsed = RECEIPT_ROW.safeParse(receipt);
    if (!parsed.success) throw new DbError("invalid_request", op, {}, receiptRowProblem(receipt) ?? undefined);
    return parsed.data;
  }

  function ledgerFor(op: string, slug: string): SubscriptionRecord {
    const tenant = tenants.get(slug);
    const record = tenant ? subscriptions.get(tenant.id) : undefined;
    if (!record) throw new DbError("not_found", op, {}, "No subscription for that slug.");
    return record;
  }

  function insertAccount(op: string, input: AccountInsert): { inserted: boolean; account: AccountRow } {
    const existing = accounts.get(input.id);
    if (existing) return { inserted: false, account: clone(existing) };
    for (const account of accounts.values()) {
      check(account.email.toLowerCase() !== input.email.toLowerCase(), op, "accounts_email_idx", "23505");
    }
    const account: AccountRow = {
      id: input.id,
      email: input.email,
      createdAt: input.createdAt ? stamp(op, input.createdAt) : now().toISOString(),
    };
    accounts.set(account.id, account);
    return { inserted: true, account: clone(account) };
  }

  function insertSession(op: string, session: SessionRow): { inserted: boolean } {
    if (sessions.has(session.id)) return { inserted: false };
    check(isUuid(session.id), op, "account_sessions_pkey", "22P02");
    check(accounts.has(session.accountId), op, "account_sessions_account_id_fkey", "23503");
    check(tenants.has(session.slug), op, "account_sessions_tenant_slug_fkey", "23503");
    sessions.set(session.id, {
      ...session,
      createdAt: stamp(op, session.createdAt),
      expiresAt: stamp(op, session.expiresAt),
    });
    return { inserted: true };
  }

  function insertInterest(op: string, input: InterestInsert): InterestRow {
    const id = input.id ?? randomUUID();
    const existing = interest.get(id);
    if (existing) return clone(existing);
    check(isUuid(id), op, "interest_submissions_pkey", "22P02");
    check(input.businessName.trim().length > 0, op, "interest_submissions_business_name_check");
    check(input.email.trim().length > 0, op, "interest_submissions_email_check");
    check(stateOk(input.state), op, "interest_submissions_state_check");
    const row: InterestRow = {
      id,
      businessName: input.businessName,
      email: input.email,
      city: input.city ?? null,
      state: input.state ?? null,
      submittedAt: stamp(op, input.submittedAt),
    };
    interest.set(id, row);
    return clone(row);
  }

  /** 0030's CHECK: null, or one of the fifty states plus DC. */
  function stateOk(state: string | null | undefined): boolean {
    return state === undefined || state === null || isStateCode(state);
  }

  /** 0028's CHECKs, by the names Postgres gives inline column checks. */
  function insertTradeIntake(op: string, input: TradeIntakeInsert): TradeIntakeRow {
    const id = input.id ?? randomUUID();
    const existing = tradeIntake.get(id);
    if (existing) return clone(existing);
    check(isUuid(id), op, "trade_intake_requests_pkey", "22P02");
    const required = [
      ["business_name", input.businessName],
      ["trade", input.trade],
      ["owner_name", input.ownerName],
      ["email", input.email],
      ["phone", input.phone],
      ["city", input.city],
    ] as const;
    for (const [column, value] of required) check(value.trim().length > 0, op, `trade_intake_requests_${column}_check`);
    check(input.services.length >= 1, op, "trade_intake_requests_services_check");
    check(input.emergency === null || input.emergency === "yes" || input.emergency === "no", op, "trade_intake_requests_emergency_check");
    check(input.consentEmail === true, op, "trade_intake_requests_consent_email_check");
    check(stateOk(input.state), op, "trade_intake_requests_state_check");
    const row: TradeIntakeRow = {
      id,
      businessName: input.businessName,
      trade: input.trade,
      website: input.website,
      ownerName: input.ownerName,
      email: input.email,
      phone: input.phone,
      acceptsTexts: input.acceptsTexts,
      city: input.city,
      state: input.state ?? null,
      towns: [...input.towns],
      services: [...input.services],
      hours: input.hours,
      emergency: input.emergency,
      license: input.license,
      street: input.street ?? null,
      notes: input.notes,
      consentEmail: input.consentEmail,
      submittedAt: stamp(op, input.submittedAt),
      ...(input.isTest ? { isTest: true } : {}),
    };
    tradeIntake.set(id, row);
    return clone(row);
  }

  function insertOpsSigninFailure(op: string, failedAt: string): void {
    opsSigninFailureId += 1;
    opsSigninFailures.push({ id: opsSigninFailureId, failedAt: new Date(stamp(op, failedAt)).getTime() });
  }

  function insertSuppression(op: string, event: SuppressionInsert): { inserted: boolean } {
    if (suppressions.has(event.id)) return { inserted: false };
    const email = normalizeEmail(event.normalizedEmail);
    check(isUuid(event.id), op, "outbound_suppressions_pkey", "22P02");
    check(suppressionEmailPasses(email), op, "outbound_suppressions_normalized_email_check");
    check(SUPPRESSION_REASON_SET.has(event.reason), op, "outbound_suppressions_reason_check");
    check(SUPPRESSION_SOURCE_PATTERN.test(event.source), op, "outbound_suppressions_source_check");
    suppressions.set(event.id, {
      id: event.id,
      normalizedEmail: email,
      reason: event.reason,
      source: event.source,
      occurredAt: stamp(op, event.occurredAt),
    });
    return { inserted: true };
  }

  // --------------------------------------------------------- stock (0011)

  const STOCK_CONTENT_TYPES: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "image/webp"]);

  function stockPhotoByKey(provider: string, providerPhotoId: string, pack: string): StockPhotoRow | undefined {
    for (const row of stockPhotos.values()) {
      if (row.provider === provider && row.providerPhotoId === providerPhotoId && row.pack === pack) return row;
    }
    return undefined;
  }

  /**
   * 0011's `stock_photos` CHECKs, by constraint name. A `fake` row (allowed
   * here only, under test) skips the Pexels hosts and the floors: Postgres
   * refuses the whole row at `stock_photos_pexels_only`, so there is no
   * further rule of its to mirror.
   */
  function insertStockPhoto(op: string, input: StockPhotoInsert): { inserted: boolean; photo: StockPhotoRow } {
    const existing = stockPhotoByKey(input.provider, input.providerPhotoId, input.pack);
    if (existing) return { inserted: false, photo: clone(existing) };
    check(input.provider === "pexels" || input.provider === "fake", op, "stock_photos_pexels_only");
    check(isUuid(input.id), op, "stock_photos_pkey", "22P02");
    check(!stockPhotos.has(input.id), op, "stock_photos_pkey", "23505");
    check(nonBlank(input.providerPhotoId), op, "stock_photos_provider_photo_id_check");
    check(STOCK_PACK_PATTERN.test(input.pack), op, "stock_photos_pack_check");
    check(STOCK_SUBJECT_PATTERN.test(input.subjectId), op, "stock_photos_subject_id_check");
    check(input.kind === "atmosphere", op, "stock_photos_kind_check");
    check(nonBlank(input.altText), op, "stock_photos_alt_text_check");
    check(STOCK_CONTENT_TYPES.has(input.contentType), op, "stock_photos_content_type_check");
    check(nonBlank(input.photographerName), op, "stock_photos_photographer_name_check");
    check(nonBlank(input.termsVersion), op, "stock_photos_terms_version_check");
    check(CALENDAR_DATE.test(input.termsReadOn), op, "stock_photos_terms_read_on", "22007");
    check(stockStorageUnderOwnId(input.id, input.storagePath), op, "stock_photos_storage_under_own_id");
    if (input.provider === "pexels") {
      check(stockFloorsPass(input.width, input.height), op, "stock_photos_floors");
      check(input.providerPageUrl.startsWith(PEXELS_PAGE_PREFIX), op, "stock_photos_provider_page_url_check");
      check(input.photographerUrl.startsWith(PEXELS_PAGE_PREFIX), op, "stock_photos_photographer_url_check");
      check(PEXELS_LICENSE_NAMES.has(input.licenseName), op, "stock_photos_license_name_check");
      check(input.termsUrl === PEXELS_TERMS_URL, op, "stock_photos_terms_url_check");
      check(input.sourceUrl.startsWith(PEXELS_IMAGE_PREFIX), op, "stock_photos_source_url_check");
      check(SHA256_HEX.test(input.sourceSha256), op, "stock_photos_source_sha256_check");
    }
    const row: StockPhotoRow = {
      ...clone(input),
      retrievedAt: stamp(op, input.retrievedAt),
      status: "pending",
      reviewedAt: null,
      reviewedBy: null,
      reviewAttestation: null,
      withdrawnAt: null,
      withdrawnBy: null,
      withdrawReason: null,
      createdAt: now().toISOString(),
    };
    stockPhotos.set(row.id, row);
    return { inserted: true, photo: clone(row) };
  }

  /** The same three moves and errors as the postgres adapter; the trigger's other refusals cannot arise through this. */
  function moveStockPhoto(
    op: string,
    id: string,
    from: StockPhotoStatus,
    patch: Partial<StockPhotoRow>,
    actor: Readonly<Record<string, string>>,
  ): StockPhotoRow {
    const problem = stockActorProblem(actor);
    if (problem) throw new DbError("invalid_request", op, {}, `The ${problem} field is blank or not a valid time.`);
    const current = isUuid(id) ? stockPhotos.get(id) : undefined;
    if (!current) throw new DbError("not_found", op, {}, "No library row with that id.");
    if (current.status !== from) throw new DbError("conflict", op, {}, `The row is not ${from}.`);
    const next: StockPhotoRow = { ...current, ...patch };
    stockPhotos.set(id, next);
    return clone(next);
  }

  function stockMediaRow(record: Omit<StockMediaRow, "slug">): StockMediaRow {
    return clone({ ...record, slug: slugOf(record.tenantId) });
  }

  /** 0011's `media_pexels_provenance`, clause for clause, for a pexels row. */
  function mediaPexelsProvenancePasses(row: Omit<StockMediaRow, "slug">): boolean {
    return (
      [
        row.providerPhotoId,
        row.providerPageUrl,
        row.photographerName,
        row.photographerUrl,
        row.licenseName,
        row.termsUrl,
        row.termsVersion,
        row.sourceUrl,
        row.sourceSha256,
        row.reviewStatus,
        row.reviewedBy,
      ].every(nonBlank) &&
      CALENDAR_DATE.test(row.termsReadOn) &&
      isInstantString(row.retrievedAt) &&
      isInstantString(row.reviewedAt) &&
      nonBlank(row.stockPhotoId) &&
      row.providerPageUrl.startsWith(PEXELS_PAGE_PREFIX) &&
      row.photographerUrl.startsWith(PEXELS_PAGE_PREFIX) &&
      row.sourceUrl.startsWith(PEXELS_IMAGE_PREFIX) &&
      row.termsUrl === PEXELS_TERMS_URL &&
      PEXELS_LICENSE_NAMES.has(row.licenseName) &&
      SHA256_HEX.test(row.sourceSha256) &&
      (row.reviewStatus === "approved" || row.reviewStatus === "withdrawn") &&
      MEDIA_STOCK_STORAGE_PATTERN.test(row.storagePath)
    );
  }

  function insertStockMedia(op: string, slug: string, input: StockMediaInsert): { inserted: boolean; media: StockMediaRow } {
    if (input.reviewStatus !== "approved") throw new DbError("invalid_request", op, {}, "Only an approved library row is placed.");
    const tenant = tenantOrThrow(op, slug);
    for (const record of stockMedia.values()) {
      if (record.tenantId === tenant.id && record.providerPhotoId === input.providerPhotoId) {
        return { inserted: false, media: stockMediaRow(record) };
      }
    }
    check(input.license === "pexels" || input.license === "fake", op, "media_license_check");
    check(nonBlank(input.altText), op, "media_alt_text_check");
    check(stockPhotos.has(input.stockPhotoId), op, "media_stock_photo_id_fkey", "23503");
    const record: Omit<StockMediaRow, "slug"> = {
      ...clone(input),
      id: randomUUID(),
      tenantId: tenant.id,
      slot: STOCK_MEDIA_SLOT,
      reviewStatus: "approved",
      retrievedAt: stamp(op, input.retrievedAt),
      reviewedAt: stamp(op, input.reviewedAt),
      createdAt: now().toISOString(),
    };
    if (record.license === "pexels") check(mediaPexelsProvenancePasses(record), op, "media_pexels_provenance");
    stockMedia.set(record.id, record);
    return { inserted: true, media: stockMediaRow(record) };
  }

  const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

  // Owner photo links, grants and media (0012), in their own module.
  const photos = fakePhotoTables({
    now,
    tenantOrThrow,
    tenantBySlug: (slug) => tenants.get(slug),
    slugOf,
    hasAccount: (id) => accounts.has(id),
  });

  const facts = fakeFactConfirmTables({ tenantOrThrow, tenantBySlug: (slug) => tenants.get(slug) });
  const leads = fakeSiteLeads({ tenantOrThrow, tenantBySlug: (slug) => tenants.get(slug) }, now);
  // 0040: the request link reads the edits, and the edits read the requests, each through a lookup.
  let editLink: (id: string) => { tenantId: string; changeRequestId: string | null } | null = () => null;
  const changeRequests = fakeChangeRequests(
    { tenantOrThrow, tenantBySlug: (slug) => tenants.get(slug), slugOf, editLink: (id) => editLink(id) },
    now,
  );
  const edits = fakeFactEdits({
    tenantOrThrow,
    tenantBySlug: (slug) => tenants.get(slug),
    slugOf,
    correctionTenant: async (id) => {
      for (const tenant of tenants.values()) {
        if ((await facts.factCorrections.listBySlug(tenant.slug)).some((c) => c.id === id)) return tenant.id;
      }
      return null;
    },
    changeRequestTenant: (id) => changeRequests.tenantOf(id),
  });
  editLink = edits.link;
  const domains = fakeTenantDomains({ tenantOrThrow, tenantBySlug: (slug) => tenants.get(slug), slugOf });
  const publishing = fakePublishing({ tenantOrThrow, tenantBySlug: (slug) => tenants.get(slug) });
  const terms = fakeTermsAcceptances({ tenantOrThrow, tenantBySlug: (slug) => tenants.get(slug) });
  const offers = fakeSiteOffers({ tenantOrThrow, tenantBySlug: (slug) => tenants.get(slug), slugOf });
  const gallery = fakeOwnerGallery({ tenantOrThrow, tenantBySlug: (slug) => tenants.get(slug), slugOf });
  const reviewList = fakeReviewCustomers({ tenantOrThrow, tenantBySlug: (slug) => tenants.get(slug), slugOf });
  const command = fakeCommandService({ tenantOrThrow, tenantBySlug: (slug) => tenants.get(slug), slugOf });
  const takedowns = fakeTakedownRequests({ tenantOrThrow, tenantBySlug: (slug) => tenants.get(slug), slugOf });
  const holds = inMemorySitePhotoHolds((slug) => tenants.has(slug));

  // ------------------------------------------------------------- seeding

  const seed = options.seed ?? {};
  if (seed.organizations) for (const org of seed.organizations) insertOrganization(org.name, org.id);
  else insertOrganization(NORTH_ORG_NAME, FAKE_NORTH_ORG_ID);

  const northId = () => [...organizations.values()].find((o) => o.name === NORTH_ORG_NAME)?.id ?? FAKE_NORTH_ORG_ID;

  for (const account of seed.accounts ?? []) insertAccount("seed.accounts", account);
  for (const tenant of seed.tenants ?? []) insertTenant("seed.tenants", { ...tenant, orgId: tenant.orgId ?? northId() });
  for (const site of seed.sites ?? []) {
    const tenant = tenantOrThrow("seed.sites", site.slug);
    if ("output" in site) {
      const started = begin("seed.sites", tenant.id, { startedAt: site.output.startedAt, channel: site.output.channel });
      complete("seed.sites", tenant, started.id, site.output);
    } else if ("failure" in site) {
      const started = begin("seed.sites", tenant.id, { startedAt: site.failure.startedAt ?? site.failure.at });
      fail("seed.sites", tenant, started.id, site.failure);
    } else {
      begin("seed.sites", tenant.id, site.generating);
    }
  }
  for (const sub of seed.subscriptions ?? []) {
    const fields: SubscriptionFields = {
      state: sub.state ?? "none",
      ownerEmail: sub.ownerEmail ?? null,
      accountId: sub.accountId ?? null,
      claimedAt: sub.claimedAt ?? null,
      tier: sub.tier ?? null,
      startedAt: sub.startedAt ?? null,
      billingAnchorDay: sub.billingAnchorDay ?? null,
      currentPeriodEnd: sub.currentPeriodEnd ?? null,
      canceledAt: sub.canceledAt ?? null,
      publishedAt: sub.publishedAt ?? null,
      activeSessionId: sub.activeSessionId ?? null,
      // Unknown unless the seed says: a row before 0018's flag was written.
      live: sub.live ?? null,
    };
    upsertSubscription("seed.subscriptions", sub.slug, fields);
    const record = ledgerFor("seed.subscriptions", sub.slug);
    record.processedEventKeys = [...(sub.processedEventKeys ?? [])];
    record.receipts = (sub.receipts ?? []).map((receipt) => storableReceipt("seed.subscriptions", receipt));
  }
  for (const session of seed.sessions ?? []) insertSession("seed.sessions", session);
  for (const row of seed.interest ?? []) insertInterest("seed.interest", row);
  for (const row of seed.tradeIntake ?? []) insertTradeIntake("seed.tradeIntake", row);
  for (const event of seed.suppressions ?? []) insertSuppression("seed.suppressions", event);
  for (const row of seed.opsSigninFailures ?? []) insertOpsSigninFailure("seed.opsSigninFailures", row.failedAt);
  for (const row of seed.actionLog ?? []) photos.seedActionLog("seed.actionLog", row);

  /** 0019's `tenant_purge_blockers`, in its order, for what the fake holds. */
  function fakePurgeBlockers(t: TenantRow): string[] {
    const b: string[] = [];
    if (t.status !== "preview") b.push(`status:${t.status}`);
    if (t.customDomain !== null) b.push("custom_domain");
    if (t.ownerEmail !== null || t.ownerName !== null) b.push("owner");
    if (t.publishedAt !== null) b.push("published");
    const s = subscriptions.get(t.id);
    if (s) {
      if (s.state !== "none") b.push(`subscription:${s.state}`);
      if (s.accountId !== null || s.ownerEmail !== null || s.claimedAt !== null) b.push("claim");
      if (s.receipts.length > 0 || s.processedEventKeys.length > 0 || s.activeSessionId !== null || s.startedAt !== null || s.publishedAt !== null) {
        b.push("billing_history");
      }
    }
    if ([...sessions.values()].some((x) => x.slug === t.slug)) b.push("account_session");
    b.push(...facts.purgeBlockersOf(t.id));
    b.push(...photos.purgeBlockersOf(t.id));
    return b;
  }

  // ------------------------------------------------------------ interface
  // ------------------------------------------------------------ interface

  return {
    kind: "fake",

    counts: () => ({
      organizations: organizations.size,
      tenants: tenants.size,
      sites: sites.size,
      sitePages: [...pages.values()].reduce((n, m) => n + m.size, 0),
      subscriptions: subscriptions.size,
      accounts: accounts.size,
      sessions: sessions.size,
      interest: interest.size,
      tradeIntake: tradeIntake.size,
      suppressions: suppressions.size,
      opsSigninFailures: opsSigninFailures.length,
      stockPhotos: stockPhotos.size,
      stockMedia: stockMedia.size,
      ...photos.counts(),
      magicLinkUses: magicLinkUses.size,
      ...facts.counts(),
      siteLeads: leads.count(),
      changeRequests: changeRequests.count(),
      factEdits: edits.count(),
      tenantDomains: domains.count(),
      publishing: publishing.count(),
      termsAcceptances: terms.count(),
      siteOffers: offers.count(),
      ownerGallery: gallery.count(),
      reviewCustomers: reviewList.count(),
      commandService: command.count(),
      takedownRequests: takedowns.count(),
      sitePhotoHolds: holds.count(),
    }),

    organizations: {
      getIdByName: async (name) => {
        const matches = [...organizations.values()].filter((o) => o.name === name);
        matches.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        return matches[0]?.id ?? null;
      },
    },

    tenants: {
      getBySlug: async (slug) => {
        const tenant = tenants.get(slug);
        return tenant ? clone(tenant) : null;
      },
      insert: async (input) => insertTenant("tenants.insert", { ...input, status: "preview" }),
      updatePreview: async (slug, patch) => {
        const allowed: TenantPreviewPatch = {
          businessName: patch.businessName,
          city: patch.city,
          vertical: patch.vertical,
          previewFacts: patch.previewFacts,
          previewProof: patch.previewProof,
          presentationSeed: patch.presentationSeed,
          previewSentAt: patch.previewSentAt,
          repliedAt: patch.repliedAt,
        };
        return patchTenant("tenants.updatePreview", slug, allowed);
      },
      updateLifecycle: async (slug, patch) => {
        const allowed: TenantLifecyclePatch = {
          status: patch.status,
          ownerEmail: patch.ownerEmail,
          ownerName: patch.ownerName,
          publishedAt: patch.publishedAt,
          closedAt: patch.closedAt,
          purgeAfter: patch.purgeAfter,
        };
        return patchTenant("tenants.updateLifecycle", slug, allowed);
      },
      listForOps: async () =>
        [...tenants.values()]
          .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
          .map((tenant): TenantOpsRow => {
            const summaries: SiteSummary[] = sitesOf(tenant.id).map((record) => ({
              ...siteRow(record),
              pageCount: pages.get(record.id)?.size ?? 0,
            }));
            return { ...clone(tenant), ...deriveGeneration(summaries) };
          }),
    },

    sites: {
      beginGeneration: async (slug, start) => {
        const tenant = tenantOrThrow("sites.beginGeneration", slug);
        return siteRow(begin("sites.beginGeneration", tenant.id, start));
      },
      completeGeneration: async (slug, siteId, output) =>
        complete("sites.completeGeneration", tenantOrThrow("sites.completeGeneration", slug), siteId, output),
      failGeneration: async (slug, siteId, failure) =>
        fail("sites.failGeneration", tenantOrThrow("sites.failGeneration", slug), siteId, failure),
      insertGeneration: async (slug, output) => {
        const op = "sites.insertGeneration";
        const tenant = tenantOrThrow(op, slug);
        const served = pickReady(sitesOf(tenant.id));
        if (served) return { inserted: false, site: siteRow(served) };
        const started = begin(op, tenant.id, { startedAt: output.startedAt, channel: output.channel });
        return complete(op, tenant, started.id, output);
      },
      recordFailure: async (slug, failure) => {
        const op = "sites.recordFailure";
        const tenant = tenantOrThrow(op, slug);
        const started = begin(op, tenant.id, {
          startedAt: failure.startedAt ?? failure.at,
          ...(failure.channel !== undefined ? { channel: failure.channel } : {}),
        });
        return fail(op, tenant, started.id, failure);
      },
      getReady: async (slug) => {
        const tenant = tenants.get(slug);
        if (!tenant) return null;
        const served = pickReady(sitesOf(tenant.id));
        if (!served) return null;
        const row: StoredSiteRow = { ...siteRow(served), pages: pagesOf(served.id) };
        return row;
      },
      getServed: async (slug) => {
        const tenant = tenants.get(slug);
        if (!tenant) return null;
        const served = pickReady(sitesOf(tenant.id));
        if (!served) return null;
        const row: ServedSiteRow = { ...siteRow(served), pages: pagesOf(served.id), planJson: clone(served.planJson) };
        return row;
      },
      stampBuiltFacts: async (slug, input) => {
        const tenant = tenants.get(slug);
        if (!tenant) throw new DbError("not_found", "sites.stampBuiltFacts", {}, "No tenant for that slug.");
        const site = sites.get(input.siteId);
        if (!site || site.tenantId !== tenant.id || site.status !== "ready") return false;
        const plan = site.planJson;
        if (!plan || typeof plan !== "object" || Array.isArray(plan)) return false;
        const fields = plan as Record<string, unknown>;
        if (fields["factsSha256"] !== input.factsSha256 || fields["builtFacts"] !== undefined) return false;
        site.planJson = { ...clone(fields), builtFacts: clone(input.builtFacts) };
        return true;
      },
      promote: async (slug, input) => promoteSite(slug, input.replaces, input.output),
      recordPromoteFailure: async (slug, failure) => recordPromoteFailure(slug, failure),
      recordRegenerateDiscard: async (slug, discard) => recordRegenerateDiscard(slug, discard),
      recordDraft: async (slug, output) => recordDraft(slug, output),
      getDraft: async (slug) => {
        const tenant = tenants.get(slug);
        if (!tenant) return null;
        let newest: SiteRecord | null = null;
        for (const site of sitesOf(tenant.id)) {
          if (site.channel === FACT_DRAFT_CHANNEL && (newest === null || site.version > newest.version)) newest = site;
        }
        if (!newest) return null;
        const row: ServedSiteRow = { ...siteRow(newest), pages: pagesOf(newest.id), planJson: clone(newest.planJson) };
        return row;
      },
      getLatest: async (slug) => {
        const tenant = tenants.get(slug);
        if (!tenant) return null;
        let newest: SiteRecord | null = null;
        for (const site of sitesOf(tenant.id)) if (newest === null || site.version > newest.version) newest = site;
        return newest ? siteRow(newest) : null;
      },
      getLatestFailure: async (slug) => {
        const tenant = tenants.get(slug);
        if (!tenant) return null;
        const latest = pickLatestFailure(sitesOf(tenant.id));
        return latest ? siteRow(latest) : null;
      },
      supersedeFailed: async (slug) => supersedeFailedRows(slug),
    },

    subscriptions: {
      getBySlug: async (slug) => {
        const tenant = tenants.get(slug);
        const record = tenant ? subscriptions.get(tenant.id) : undefined;
        return record ? subscriptionRow(record) : null;
      },
      upsert: async (slug, fields) => upsertSubscription("subscriptions.upsert", slug, fields),
      getVersioned: async (slug) => {
        const tenant = tenants.get(slug);
        const record = tenant ? subscriptions.get(tenant.id) : undefined;
        return record ? { row: subscriptionRow(record), version: record.updatedAt } : { row: null, version: null };
      },
      // Issue #298: the postgres adapter's one conditional statement, as one
      // synchronous step (no await between the check and the write).
      writeIfCurrent: async (slug, version, fields, ledgers) => {
        const op = "subscriptions.writeIfCurrent";
        const tenant = tenantOrThrow(op, slug);
        checkSubscriptionFields(op, fields);
        const receipts = ledgers.receipts.map((r) => storableReceipt(op, r));
        const existing = subscriptions.get(tenant.id);
        if (version === null ? existing !== undefined : existing === undefined || existing.updatedAt !== version) return { written: false };
        const record: SubscriptionRecord = {
          ...normalizeFields(op, fields),
          tenantId: tenant.id,
          processedEventKeys: [...new Set(ledgers.processedEventKeys)],
          receipts: [...new Map(receipts.map((r) => [r.key, r])).values()],
          updatedAt: nextUpdatedAt(existing?.updatedAt ?? null),
        };
        subscriptions.set(tenant.id, record);
        const lost = lostWrite;
        if (lost) {
          lostWrite = null;
          await lost.after?.();
          if (lost.mode === "error") throw new DbError("upstream", op, { status: 503 });
          return { written: false };
        }
        return { written: true, row: subscriptionRow(record), version: record.updatedAt };
      },
      appendProcessedEventKey: async (slug, key) => {
        const record = ledgerFor("subscriptions.appendProcessedEventKey", slug);
        if (record.processedEventKeys.includes(key)) return { appended: false };
        record.processedEventKeys = [...record.processedEventKeys, key];
        record.updatedAt = nextUpdatedAt(record.updatedAt);
        return { appended: true };
      },
      appendReceipt: async (slug, receipt) => {
        const row = storableReceipt("subscriptions.appendReceipt", receipt);
        const record = ledgerFor("subscriptions.appendReceipt", slug);
        if (record.receipts.some((r) => r.key === row.key)) return { appended: false };
        record.receipts = [...record.receipts, row];
        record.updatedAt = nextUpdatedAt(record.updatedAt);
        return { appended: true };
      },
      listForOps: async () =>
        [...subscriptions.values()]
          .map(subscriptionRow)
          .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0)),
      // Owner email only: the fake keeps no place id (TenantRow has none).
      planHeldElsewhere: async (slug, ownerEmails) => {
        const ownId = tenants.get(slug)?.id ?? null;
        const emails = new Set(ownerEmails.map((e) => e.trim().toLowerCase()).filter((e) => e !== ""));
        for (const record of subscriptions.values()) {
          if (record.tenantId === ownId) continue;
          if (record.state !== "active" && record.state !== "past_due") continue;
          if (record.ownerEmail !== null && emails.has(record.ownerEmail.trim().toLowerCase())) return true;
        }
        return false;
      },
      slugsOwnedBy: async (ownerEmail) => {
        const email = normalizeEmail(ownerEmail);
        if (email === "") return [];
        const slugs: string[] = [];
        for (const [slug, tenant] of tenants) {
          const owner = subscriptions.get(tenant.id)?.ownerEmail ?? null;
          if (owner !== null && normalizeEmail(owner) === email) slugs.push(slug);
        }
        return slugs.sort().slice(0, OWNED_SLUGS_LIMIT);
      },
    },

    accounts: {
      getById: async (id) => {
        const account = accounts.get(id);
        return account ? clone(account) : null;
      },
      getByEmail: async (email) => {
        for (const account of accounts.values()) if (account.email === email) return clone(account);
        return null;
      },
      insert: async (input) => insertAccount("accounts.insert", input),
    },

    sessions: {
      insert: async (session) => insertSession("sessions.insert", session),
      getLive: async (id, at) => {
        if (!isUuid(id)) return null;
        const session = sessions.get(id);
        if (!session) return null;
        return new Date(session.expiresAt).getTime() > (at ?? now()).getTime() ? clone(session) : null;
      },
      expire: async (id, at) => {
        if (!isUuid(id)) return;
        const session = sessions.get(id);
        const when = at ?? now();
        if (session && new Date(session.expiresAt).getTime() > when.getTime()) {
          sessions.set(id, { ...session, expiresAt: when.toISOString() });
        }
      },
      deleteExpired: async (at) => {
        const cutoff = (at ?? now()).getTime();
        let deleted = 0;
        for (const [id, session] of sessions) {
          if (new Date(session.expiresAt).getTime() <= cutoff) {
            sessions.delete(id);
            deleted += 1;
          }
        }
        return { deleted };
      },
    },

    interest: {
      insert: async (input) => insertInterest("interest.insert", input),
      listForOps: async () =>
        [...interest.values()]
          .sort((a, b) => {
            const byTime = b.submittedAt.localeCompare(a.submittedAt);
            return byTime !== 0 ? byTime : b.id.localeCompare(a.id);
          })
          .map((row) => clone(row)),
      canDelete: async () => !deleteRevoked.has("interest"),
      purgeSubmittedBefore: async (cutoff) => purgeRequests("interest.purgeSubmittedBefore", "interest", interest, cutoff),
    },

    tradeIntake: {
      insert: async (input) => insertTradeIntake("tradeIntake.insert", input),
      listForOps: async () =>
        [...tradeIntake.values()]
          .sort((a, b) => {
            const byTime = b.submittedAt.localeCompare(a.submittedAt);
            return byTime !== 0 ? byTime : b.id.localeCompare(a.id);
          })
          .map((row) => clone(row)),
      canDelete: async () => !deleteRevoked.has("tradeIntake"),
      purgeSubmittedBefore: async (cutoff) => purgeRequests("tradeIntake.purgeSubmittedBefore", "tradeIntake", tradeIntake, cutoff),
    },

    suppressions: {
      insert: async (event) => insertSuppression("suppressions.insert", event),
      existsByNormalizedEmail: async (email) => {
        const wanted = normalizeEmail(email);
        for (const record of suppressions.values()) if (record.normalizedEmail === wanted) return true;
        return false;
      },
      reasonsByNormalizedEmails: async (emails) => {
        const wanted = new Set(emails.map((e) => normalizeEmail(e)));
        const out = new Map<string, Set<SuppressionReason>>();
        for (const record of suppressions.values()) {
          if (!wanted.has(record.normalizedEmail)) continue;
          const set = out.get(record.normalizedEmail) ?? new Set<SuppressionReason>();
          set.add(record.reason);
          out.set(record.normalizedEmail, set);
        }
        return new Map([...out].map(([k, v]) => [k, [...v]]));
      },
      count: async () => suppressions.size,
      missingIds: async (ids) => {
        const present = new Set([...suppressions.keys()].map((id) => id.toLowerCase()));
        return [...new Set(ids)].filter((id) => !present.has(id.toLowerCase())).sort();
      },
    },

    opsSigninFailures: {
      countSince: async (since) => {
        if (!isValidInstant(since)) {
          throw new DbError("invalid_request", "opsSigninFailures.countSince", {}, "since is not a valid instant.");
        }
        const from = since.getTime();
        return opsSigninFailures.filter((row) => row.failedAt >= from).length;
      },
      insert: async () => {
        insertOpsSigninFailure("opsSigninFailures.insert", now().toISOString());
      },
      deleteExpired: async () => {
        const horizon = opsSigninFailureHorizon(now()).getTime();
        const kept = opsSigninFailures.filter((row) => row.failedAt >= horizon);
        opsSigninFailures.splice(0, opsSigninFailures.length, ...kept);
      },
    },

    // 0015's shape: the primary key on the digest is the whole check. The
    // test-and-set below runs with no await between them, so two consumes
    // racing through the event loop cannot both find the key absent.
    // 0019's purge, as a dry run always: the fake never deletes a tenant (the
    // deletion is the database's, behind its trigger), so under `execute` it
    // answers with what it did, which is nothing: `would_purge` and
    // `skipped` rows, the same predicate, order, limit and blocker labels as
    // `purge_unclaimed_previews`, for what the fake holds. Confirmed facts,
    // Stripe ids and a Google connection have no fake table; 0021 attestations do.
    previewPurge: {
      run: async (args) => {
        const op = "previewPurge.run";
        const { limit } = previewPurgeArgs(op, args);
        const at = now().getTime();
        const floor = at - PREVIEW_PURGE_RETENTION_MS;
        const candidates = [...tenants.values()]
          .filter(
            (t) =>
              t.status === "preview" &&
              new Date(t.purgeAfter).getTime() < at &&
              new Date(t.createdAt).getTime() <= floor &&
              t.customDomain === null &&
              (subscriptions.get(t.id)?.state ?? "none") === "none",
          )
          .sort((a, b) => new Date(a.purgeAfter).getTime() - new Date(b.purgeAfter).getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
          .slice(0, limit);
        return candidates.map((t) => {
          const reasons = fakePurgeBlockers(t);
          return {
            tenantId: t.id,
            slug: t.slug,
            purgeAfter: new Date(t.purgeAfter).toISOString(),
            outcome: reasons.length > 0 ? ("skipped" as const) : ("would_purge" as const),
            reasons,
          };
        });
      },
    },

    // 0038's fixture purge, as a dry run always, for the same reason as
    // previewPurge: the fake never deletes a tenant. Same lists, same order,
    // same labels and the same settle exception as purge_allowlisted_fixtures.
    // The fake keeps no tenant_purges, so a missing slug is `not_found`.
    fixturePurge: {
      run: async (args) => {
        const { slugs } = fixturePurgeArgs("fixturePurge.run", args);
        return (slugs ?? [...FIXTURE_PURGE_ALLOWLIST]).map((slug) => {
          const refusal = fixtureSlugRefusal(slug);
          if (refusal !== null) return { slug, tenantId: null, outcome: "refused" as const, reasons: [refusal] };
          const t = [...tenants.values()].find((x) => x.slug === slug);
          if (!t) return { slug, tenantId: null, outcome: "absent" as const, reasons: ["not_found"] };
          const reasons = fakePurgeBlockers(t);
          if (slug === SETTLE_EXCEPTION.slug && reasons.length === 1 && reasons[0] === SETTLE_EXCEPTION.blocker) {
            const n = facts.attestationCountOf(t.id);
            if (n === SETTLE_EXCEPTION.attestations) {
              return { slug, tenantId: t.id, outcome: "would_purge" as const, reasons: [`exception:${SETTLE_EXCEPTION.blocker}:${n}`] };
            }
            reasons.push(`exception_count_mismatch:${n}`);
          }
          return { slug, tenantId: t.id, outcome: reasons.length > 0 ? ("skipped" as const) : ("would_purge" as const), reasons };
        });
      },
    },

    magicLinkUses: {
      consume: async (tokenHash, expiresAt) => {
        const op = "magicLinkUses.consume";
        if (typeof tokenHash !== "string" || !SHA256_HEX.test(tokenHash)) {
          throw new DbError("invalid_request", op, {}, "tokenHash is not 64 lowercase hex characters.");
        }
        if (!isInstantString(expiresAt)) throw new DbError("invalid_request", op, {}, "expiresAt is not a valid instant.");
        if (magicLinkUses.has(tokenHash)) return false;
        magicLinkUses.set(tokenHash, { expiresAt: new Date(expiresAt).toISOString(), usedAt: now().toISOString() });
        return true;
      },
      deleteExpired: async (at) => {
        const op = "magicLinkUses.deleteExpired";
        if (!isInstantString(at)) throw new DbError("invalid_request", op, {}, "now is not a valid instant.");
        const cutoff = new Date(at).getTime();
        let deleted = 0;
        for (const [hash, row] of magicLinkUses) {
          if (new Date(row.expiresAt).getTime() <= cutoff) {
            magicLinkUses.delete(hash);
            deleted += 1;
          }
        }
        return deleted;
      },
    },

    stockPhotos: {
      insertPending: async (input) => insertStockPhoto("stockPhotos.insertPending", input),
      getById: async (id) => {
        const row = isUuid(id) ? stockPhotos.get(id) : undefined;
        return row ? clone(row) : null;
      },
      findByProviderPhoto: async (provider, providerPhotoId, pack) => {
        const row = stockPhotoByKey(provider, providerPhotoId, pack);
        return row ? clone(row) : null;
      },
      approve: async (id, approval) =>
        moveStockPhoto(
          "stockPhotos.approve",
          id,
          "pending",
          {
            status: "approved",
            reviewedBy: approval.reviewedBy,
            reviewedAt: isInstantString(approval.reviewedAt) ? stamp("stockPhotos.approve", approval.reviewedAt) : approval.reviewedAt,
            reviewAttestation: approval.attestation,
          },
          { reviewedBy: approval.reviewedBy, reviewedAt: approval.reviewedAt, attestation: approval.attestation },
        ),
      reject: async (id, rejection) =>
        moveStockPhoto(
          "stockPhotos.reject",
          id,
          "pending",
          {
            status: "rejected",
            reviewedBy: rejection.reviewedBy,
            reviewedAt: isInstantString(rejection.reviewedAt) ? stamp("stockPhotos.reject", rejection.reviewedAt) : rejection.reviewedAt,
          },
          { reviewedBy: rejection.reviewedBy, reviewedAt: rejection.reviewedAt },
        ),
      withdraw: async (id, withdrawal) =>
        moveStockPhoto(
          "stockPhotos.withdraw",
          id,
          "approved",
          {
            status: "withdrawn",
            withdrawnBy: withdrawal.withdrawnBy,
            withdrawnAt: isInstantString(withdrawal.withdrawnAt) ? stamp("stockPhotos.withdraw", withdrawal.withdrawnAt) : withdrawal.withdrawnAt,
            withdrawReason: withdrawReasonColumn("stockPhotos.withdraw", withdrawal).withdraw_reason ?? null,
          },
          { withdrawnBy: withdrawal.withdrawnBy, withdrawnAt: withdrawal.withdrawnAt },
        ),
      listApproved: async (pack, kind) =>
        [...stockPhotos.values()]
          .filter((row) => row.pack === pack && row.kind === kind && row.status === "approved")
          .sort((a, b) => byText(a.id, b.id))
          .map((row) => clone(row)),
      // Stable sort over insertion order, which is what postgres's
      // created_at then id gives for rows written one after another.
      listAll: async () =>
        [...stockPhotos.values()]
          .sort((a, b) => byText(a.pack, b.pack) || byText(a.subjectId, b.subjectId) || byText(a.createdAt, b.createdAt))
          .map((row) => clone(row)),
    },

    stockMedia: {
      insertFromLibrary: async (slug, input) => insertStockMedia("stockMedia.insertFromLibrary", slug, input),
      listBySlug: async (slug) => {
        const tenant = tenants.get(slug);
        if (!tenant) return [];
        return [...stockMedia.values()]
          .filter((record) => record.tenantId === tenant.id)
          .sort((a, b) => byText(a.createdAt, b.createdAt))
          .map(stockMediaRow);
      },
      listForOps: async ({ stockPhotoId }) =>
        [...stockMedia.values()]
          .filter((record) => record.stockPhotoId === stockPhotoId)
          .map((record) => ({ slug: slugOf(record.tenantId), mediaId: record.id, reviewStatus: record.reviewStatus }))
          .sort(byOpsSlug),
      markWithdrawn: async (stockPhotoId) => {
        let updated = 0;
        for (const [id, record] of stockMedia) {
          if (record.stockPhotoId === stockPhotoId && record.reviewStatus === "approved") {
            stockMedia.set(id, { ...record, reviewStatus: "withdrawn" });
            updated += 1;
          }
        }
        return { updated };
      },
    },

    photoRequests: photos.photoRequests,
    sitePhotoGrants: photos.sitePhotoGrants,
    ownerMedia: photos.ownerMedia,
    sitePhotoActions: photos.sitePhotoActions,
    factAttestations: facts.factAttestations,
    factCorrections: facts.factCorrections,
    ownerEnteredFacts: facts.ownerEnteredFacts,
    siteLeads: leads.siteLeads,
    changeRequests: changeRequests.changeRequests,
    factEdits: edits.factEdits,
    tenantDomains: domains.tenantDomains,
    publishing: publishing.publishing,
    termsAcceptances: terms.termsAcceptances,
    siteOffers: offers.siteOffers,
    ownerGallery: gallery.ownerGallery,
    reviewCustomers: reviewList.reviewCustomers,
    commandService: command.commandService,
    takedownRequests: takedowns.takedownRequests,
    sitePhotoHolds: holds.table,
    loseNextSubscriptionWriteResponse: (mode, after) => {
      lostWrite = { mode, after };
    },
    siteLeadState: (slug, receivedAt, state) => leads.setState(slug, receivedAt, state),
    setTenantPlaceId: (slug, placeId) => reviewList.setPlaceId(slug, placeId),
  };
}
