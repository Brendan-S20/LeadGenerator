/**
 * The database provider's interface. ADR-0005, ADR-0017, sprint 2026-09-23-l.
 *
 * This file is the contract the store modules in `src/app/_lib/` code
 * against. It names no supabase-js type and imports nothing from the vendor:
 * every method takes and returns shapes declared here, camelCase, with
 * timestamps as ISO 8601 strings (`Date.prototype.toISOString` form), the
 * same form the Phase 1 file stores already use. Two implementations exist:
 * `postgresDb` (supabase-js with the service-role key, server only) and
 * `fakeDb` (Maps, for every unit test).
 *
 * Everything is async. There is no synchronous method anywhere on this
 * interface, because supabase-js has none (ADR-0017 decision 1).
 *
 * TENANT ISOLATION RESTS HERE, NOT ON RLS (ADR-0017, security amendment).
 * Accounts are not Supabase Auth, so no JWT exists for RLS to evaluate; the
 * service-role key backs every store and bypasses RLS. So:
 *   - Every method that reads or writes tenant-scoped data takes the tenant
 *     slug as a required argument and touches that tenant's rows only.
 *   - No method returns rows across tenants except those named `listForOps`,
 *     which exist for the operator console and nothing else.
 *   - The two deliberate exceptions, stated so nobody mistakes them for
 *     oversights: `sessions.getLive` is keyed by the session id, which is the
 *     credential itself and resolves to exactly one tenant (the store API
 *     `readSession(id)` carries no slug); `sessions.deleteExpired` sweeps
 *     every tenant's expired sessions and returns only a count.
 *   - Accounts, organizations, interest and suppressions are not tenant
 *     data. Accounts are email keyed; suppressions are address keyed with no
 *     tenant column by INV-25's design.
 *   - `opsSigninFailures` is not tenant data either, and has no slug for the
 *     same reason `sessions.deleteExpired` has none: it is the operator
 *     sign-in gate's own state (INV-28 clause 5) and holds nothing about any
 *     customer, tenant or prospect.
 *   - `stockPhotos` is not tenant data (0011: no tenant column, service role
 *     only), so its methods take no slug and `listAll` crosses no tenant
 *     boundary. `stockMedia` is: every method reading or writing one tenant's
 *     rows takes the slug, its one cross-tenant read is named `listForOps`
 *     (the P3 takedown seed), and its one cross-tenant write,
 *     `markWithdrawn`, returns a count and never a row.
 *   - `subscriptions.slugsOwnedBy` crosses tenants by owner address and
 *     returns slugs only, for the sign-in link form (issue #85); its caller
 *     mails that address and shows the visitor nothing.
 *
 * Deletes. There are exactly two deletes in this interface, both sweeps of
 * expired rows that take no key from a caller: `sessions.deleteExpired` and
 * `opsSigninFailures.deleteExpired`. Nothing else here can remove a row.
 * Tenants purge under INV-10 through the database's own cron with ADR-0014
 * condition 2's predicate, never through application code; suppressions and
 * receipts are append only by law and by schema; a sign-out expires its
 * session rather than deleting it, so the two sweeps stay the only deletes.
 * The stock library adds none: a wrong fetch is rejected and a pulled photo
 * is withdrawn, both status moves, and 0011 refuses delete on `stock_photos`
 * for every role. `fake.test.ts` pins the list by name.
 *
 * Idempotency. Where a method is marked idempotent, a second call with the
 * same id (or slug, or key) is on-conflict-do-nothing: it succeeds, changes
 * nothing, and says so through `inserted: false` or `appended: false`. Both
 * implementations behave identically here, and `fake.test.ts` pins it. The
 * postgres side uses ignore-duplicates, never merge-duplicates, for every
 * idempotent insert: merge is an UPDATE, which 0006's trigger refuses.
 *
 * JSON columns are typed `Jsonb` (`unknown`) in both directions on purpose.
 * The adapter does not know `BusinessFacts` or `ProofFeed`; the store that
 * owns the shape parses it with its own zod schema on read, which is the
 * convention for every external input and a database row is one.
 */

import type { TierId } from "../billing/tiers";
import type { PackId } from "@/lib/industry/packs";

/** A jsonb column's value. The owning store validates it on read. */
export type Jsonb = unknown;

// ------------------------------------------------------------- organizations

export interface OrganizationsTable {
  /**
   * The id of the organization with this exact name, or null. The caller
   * resolves "The North" (0001's bootstrap row) once and passes the id to
   * `tenants.insert`.
   */
  getIdByName(name: string): Promise<string | null>;
}

// ------------------------------------------------------------------ tenants

/** `tenant_status` in 0001. `preview` is the prospect stage (ADR-0014). */
export type TenantStatus = "preview" | "publishing" | "live" | "paused" | "offboarding" | "closed";

export const TENANT_STATUSES: readonly TenantStatus[] = [
  "preview",
  "publishing",
  "live",
  "paused",
  "offboarding",
  "closed",
];

/**
 * One `tenants` row, the columns the stores read. Deliberately absent:
 * `share_token` (a credential; ADR-0008 derives tokens from the slug and
 * nothing here needs the column), the Stripe ids and `place_id` (no store
 * reads them yet; add them when one does).
 */
export interface TenantRow {
  readonly id: string;
  readonly orgId: string;
  readonly slug: string;
  readonly status: TenantStatus;
  readonly businessName: string | null;
  readonly city: string | null;
  readonly vertical: string | null;
  /** BusinessFacts-shaped, operator authored, non-Google. INV-22. */
  readonly previewFacts: Jsonb | null;
  /** ProofFeed-shaped. The database refuses any `gbp_live` provenance in it. */
  readonly previewProof: Jsonb | null;
  /** ADR-0010 seed override. Null means derive from the slug. */
  readonly presentationSeed: string | null;
  readonly previewSentAt: string | null;
  readonly repliedAt: string | null;
  /** INV-10. Never null in the schema; claim extends it. */
  readonly purgeAfter: string;
  readonly leadId: string | null;
  readonly ownerEmail: string | null;
  readonly ownerName: string | null;
  readonly customDomain: string | null;
  readonly createdAt: string;
  readonly publishedAt: string | null;
  readonly closedAt: string | null;
}

/**
 * A new tenant. There is no `status` field: every tenant is born a prospect
 * in `preview` (ADR-0014), so an insert cannot mint a customer. Lifecycle
 * moves go through `updateLifecycle`.
 */
export interface TenantInsert {
  /** From `organizations.getIdByName("The North")`. Required: 0001's NOT NULL FK. */
  readonly orgId: string;
  readonly slug: string;
  readonly businessName?: string | null;
  readonly city?: string | null;
  readonly vertical?: string | null;
  readonly previewFacts?: Jsonb | null;
  readonly previewProof?: Jsonb | null;
  readonly presentationSeed?: string | null;
  readonly leadId?: string | null;
  /**
   * 0069: the /start request this tenant was made from. Written on insert only
   * and never read back (`TenantRow` does not carry it), so the tenant reads
   * work before 0069 is applied.
   */
  readonly intakeRequestId?: string | null;
  /** Defaults to the schema's `now() + 90 days`. */
  readonly purgeAfter?: string;
}

/** Prospect-stage fields. `undefined` leaves a column alone; `null` clears it. */
export interface TenantPreviewPatch {
  readonly businessName?: string | null;
  readonly city?: string | null;
  readonly vertical?: string | null;
  readonly previewFacts?: Jsonb | null;
  readonly previewProof?: Jsonb | null;
  readonly presentationSeed?: string | null;
  readonly previewSentAt?: string | null;
  readonly repliedAt?: string | null;
}

/**
 * Lifecycle fields. `purgeAfter` can be extended, never cleared (NOT NULL);
 * claim extends it, per ADR-0014 condition 2.
 */
export interface TenantLifecyclePatch {
  readonly status?: TenantStatus;
  readonly ownerEmail?: string | null;
  readonly ownerName?: string | null;
  readonly publishedAt?: string | null;
  readonly closedAt?: string | null;
  readonly purgeAfter?: string;
}

/**
 * Generation state as the ops console shows it, derived from `sites` rows:
 * a `ready` row means `ready` (it is what serves); otherwise the newest row
 * decides, `generating` or `qa_failed` (shown as `failed`); no rows is `none`.
 * A process that died mid-generation leaves its row `generating`; the console
 * shows that honestly rather than guessing, until ADR-0006's lease exists.
 */
export type GenerationStatus = "none" | "generating" | "ready" | "failed";

export interface SiteSummary extends SiteRow {
  readonly pageCount: number;
}

/**
 * One row of the operator console's prospect listing. ADR-0014 condition 1:
 * `status` is on every row and prospects are included, because this is the
 * operator's view of everything, not a customer query.
 */
export interface TenantOpsRow extends TenantRow {
  readonly generation: GenerationStatus;
  /** The served site, if any. */
  readonly readySite: SiteSummary | null;
  /** The newest failed attempt, if any, whether or not a ready site exists. */
  readonly latestFailure: SiteRow | null;
}

export interface TenantsTable {
  getBySlug(slug: string): Promise<TenantRow | null>;
  /**
   * Idempotent by slug: an existing slug is left untouched and returned with
   * `inserted: false`, so a caller can tell a fresh record from a collision.
   */
  insert(input: TenantInsert): Promise<{ inserted: boolean; tenant: TenantRow }>;
  /** Throws `DbError` kind `not_found` when the slug has no row. */
  updatePreview(slug: string, patch: TenantPreviewPatch): Promise<TenantRow>;
  /** Throws `DbError` kind `not_found` when the slug has no row. */
  updateLifecycle(slug: string, patch: TenantLifecyclePatch): Promise<TenantRow>;
  /** OPS ONLY. Every tenant, prospects included, with generation state. Ordered by slug. */
  listForOps(): Promise<TenantOpsRow[]>;
}

// -------------------------------------------------------- sites, site_pages

export type SiteStatus = "generating" | "qa_failed" | "ready" | "published" | "superseded";

export interface SitePageInput {
  readonly path: string;
  readonly title: string;
  /** Structured content (docs/02). */
  readonly sections: Jsonb;
  readonly meta?: Jsonb;
  /** The byte-identical serving cache, 0004's flagged exception. */
  readonly renderedHtml: string;
}

export interface GenerationStart {
  readonly startedAt: string;
  readonly channel?: string;
}

/** What a finished generation writes. */
export interface GenerationOutput {
  /** `sites.plan_json`, NOT NULL in the schema. */
  readonly planJson: Jsonb;
  readonly theme?: Jsonb;
  readonly channel: string;
  readonly costUsd: number;
  readonly ms: number;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly qaReport: Jsonb;
  readonly pages: readonly SitePageInput[];
}

export interface GenerationFailure {
  /** `FailureRecord.error`. Stored in `sites.last_error`. */
  readonly error: string;
  /** `FailureRecord.at`. Stored in `sites.finished_at`. */
  readonly at: string;
  /** Present when the cause was the QA gate rather than an exception. */
  readonly qaReport?: Jsonb;
  /** A crash can precede the plan; `plan_json` is NOT NULL, so this defaults to `{}`. */
  readonly planJson?: Jsonb;
  readonly channel?: string;
  readonly startedAt?: string;
  /** Model spend before the failure, stored in `gen_cost_usd`. Absent when not known. At least 0. */
  readonly costUsd?: number;
  /** Time spent before the failure, stored in `gen_ms` (rounded). Absent when not known. At least 0. */
  readonly ms?: number;
}

export interface SiteRow {
  readonly id: string;
  readonly tenantId: string;
  readonly slug: string;
  readonly version: number;
  readonly status: SiteStatus;
  readonly channel: string | null;
  readonly costUsd: number | null;
  readonly ms: number | null;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly qaReport: Jsonb | null;
  readonly lastError: string | null;
  readonly createdAt: string;
}

export interface SitePageRow {
  readonly path: string;
  readonly title: string;
  readonly meta: Jsonb;
  readonly sections: Jsonb;
  readonly renderedHtml: string | null;
}

export interface StoredSiteRow extends SiteRow {
  /** Ordered by path. */
  readonly pages: readonly SitePageRow[];
}

/** The served row with its stored inputs (`sites.plan_json`). */
export interface ServedSiteRow extends StoredSiteRow {
  readonly planJson: Jsonb;
}

export type SitePromoteResult =
  | { readonly outcome: "promoted"; readonly site: SiteRow }
  | { readonly outcome: "stale"; readonly served: SiteRow | null };

/**
 * The one sanctioned replacement of a served site: the owner photo promote
 * (ADR-0019 decision 6, amending ADR-0017 adapter decision 1; migration
 * 0013). Declared first by the platform-engineer in
 * `src/app/_lib/sites/promote-tables.ts` and moved here verbatim; that file
 * re-exports these.
 *
 * Why one transaction: readers pick the lowest ready version, and 0008's
 * partial unique index allows one ready row per tenant, so the new row
 * cannot turn ready while the old one is. Done as separate PostgREST calls
 * the tenant would have no ready row for one round trip, and a preview
 * request landing there starts a generation (generate-on-request, ADR-0012),
 * a model call on the api channel. So postgres calls 0013's `promote_site`
 * as one RPC, and the fake does the same moves with no await between them:
 * neither has an observable moment with zero ready rows.
 */
export interface SitePromoteTable {
  /** The tenant's served (`ready`) row with its pages and `plan_json`, or null. */
  getServed(slug: string): Promise<ServedSiteRow | null>;
  /**
   * Compare and set, in one transaction: when `replaces` is still the
   * tenant's ready row, it becomes `superseded` and a new row at the next
   * version, carrying `output` and its pages, becomes `ready`. Otherwise
   * nothing served changes, the new row (if written) is `superseded`, and the
   * answer is `stale` with whatever is served now. `not_found` for an unknown
   * slug; `invalid_request` (code 22023) for an output 0013 refuses: at least
   * one page, each with a `/` path, non-null sections and non-empty HTML,
   * object `planJson` and `qaReport`, a non-empty channel, non-negative cost
   * and ms, ISO 8601 start and finish.
   */
  promote(slug: string, input: { readonly replaces: string; readonly output: GenerationOutput }): Promise<SitePromoteResult>;
  /**
   * A promote that failed its gate, recorded without touching what is served.
   * Not `recordFailure`: that row reads as the tenant's latest failure, which
   * generate-on-request serves in place of the site. Recorded as a MARKED
   * row: status `superseded` (never served, never a failure `getLatestFailure`
   * returns, never `generating`), channel `PROMOTE_FAILURE_CHANNEL`, with
   * `last_error`, `qa_report` and `finished_at` from the failure, at the
   * tenant's next version, pages none. `not_found` for an unknown slug.
   */
  recordPromoteFailure(slug: string, failure: GenerationFailure): Promise<void>;
  /**
   * Issue #520 follow-up: records on the served (`ready`) row `siteId` the
   * facts it was built from, as `plan_json.builtFacts`, and touches nothing
   * else. Only while that row is still ready, still carries `factsSha256` and
   * has no `builtFacts` yet: true when written, false otherwise (the row moved
   * on, or already carries them). A version stored before #520 gets this just
   * before the owner's first fact change, so that change neither takes the
   * site down nor goes public before the owner confirms it.
   */
  stampBuiltFacts(slug: string, input: { readonly siteId: string; readonly factsSha256: string; readonly builtFacts: Jsonb }): Promise<boolean>;
  /**
   * A regenerate candidate that was built and then not swapped in (ADR-0023
   * decision 4), recorded without touching what is served. The same marked
   * row mechanism as `recordPromoteFailure`, with the second mark: status
   * `superseded` (never served, never a failure `getLatestFailure` returns,
   * never `generating`), channel `REGENERATE_DISCARD_CHANNEL`, no pages, at
   * the tenant's next version. `last_error` names the reason first
   * (`qa_failed`, `stale`, `unchanged`, then `: detail` when one is given),
   * and the spend lands in `gen_cost_usd` and `gen_ms` (ADR-0012 decision 3:
   * every build records its cost), because a discarded candidate still paid
   * for its model call. Never `qa_failed`: that row is what generate-on-request
   * serves in place of the site. Returns the row written. `not_found` for an
   * unknown slug; `invalid_request` (code 22023) for a discard
   * `regenerateDiscardProblem` refuses, with nothing written.
   */
  recordRegenerateDiscard(slug: string, discard: RegenerateDiscard): Promise<SiteRow>;
  /**
   * A paid tenant's unpublished fact-edit draft (INV-9, ruled 2026-10-29,
   * Option 1; ADR-0041), recorded without touching what is served. The same
   * marked row mechanism as the two marks above, with the third mark: status
   * `superseded` (never served, never a failure, never `generating`), channel
   * `FACT_DRAFT_CHANNEL`, at the tenant's next version, carrying `output`'s
   * plan and pages so the draft can later be promoted as is. `output.channel`
   * is not stored in `channel` (the mark is); a caller that wants it keeps it
   * in `qaReport`. `not_found` for an unknown slug; `invalid_request` (code
   * 22023) for an output the promote would refuse (`promoteOutputProblem`),
   * with nothing written.
   */
  recordDraft(slug: string, output: GenerationOutput): Promise<SiteRow>;
  /** The tenant's newest `FACT_DRAFT_CHANNEL` row with its plan and pages, or null. Current or stale is the caller's call. */
  getDraft(slug: string): Promise<ServedSiteRow | null>;
}

/**
 * The channel a recorded promote failure carries, the mark with `superseded`
 * and a `lastError`. Not "promote", which a successful promote's own row
 * carries (the platform's `generation.channel`).
 */
export const PROMOTE_FAILURE_CHANNEL = "promote_failed";

/**
 * The channel a discarded regenerate candidate carries (ADR-0023 decision 4),
 * the second mark with `superseded` and a `lastError`. Not the generation's
 * own channel (`api`, `handoff`): a row carrying that and `superseded` would
 * read as a served version that was later replaced, and a discard was never
 * served. A caller that wants the generation's channel on the record puts it
 * in `qaReport`.
 */
export const REGENERATE_DISCARD_CHANNEL = "regenerate_discarded";

/**
 * The channel an unpublished fact-edit draft carries (ADR-0041), the third
 * mark with `superseded`. Never served: the only way its pages reach the live
 * host is `promote`, after the owner confirms the facts it was built from.
 */
export const FACT_DRAFT_CHANNEL = "fact_edit_draft";

/**
 * Why a regenerate candidate was discarded (ADR-0023 decision 4, and
 * decision 7's ruling B1 for the two owner-photo reasons):
 *   qa_failed                the candidate failed the promote's full gate;
 *   stale                    a photo promote or another regenerate swapped
 *                            first (`promote` answered `stale`); never retried;
 *   unchanged                the candidate is byte-equal to what is served, so
 *                            there was nothing to swap and no notice to send;
 *   owner_photo_unplaceable  the candidate would drop a served owner photo the
 *                            owner did not ask to take down, because the new
 *                            plan has no position for it (B1);
 *   owner_photo_below_floor  the same, because the photo is under the size
 *                            floor of every position the plan offers (B1,
 *                            docs/05 section 7).
 * Stored as the head of `last_error` (no schema CHECK), so widening this list
 * needs no migration; `regenerateDiscardReasonOf` reads it back.
 */
export type RegenerateDiscardReason = "qa_failed" | "stale" | "unchanged" | "owner_photo_unplaceable" | "owner_photo_below_floor";

export const REGENERATE_DISCARD_REASONS: readonly RegenerateDiscardReason[] = Object.freeze([
  "qa_failed",
  "stale",
  "unchanged",
  "owner_photo_unplaceable",
  "owner_photo_below_floor",
]);

/** What `recordRegenerateDiscard` writes. Every field but the two optional JSON ones is required: a discard always has a cost. */
export interface RegenerateDiscard {
  readonly reason: RegenerateDiscardReason;
  /**
   * Optional, operator-facing, at most 500 characters, one line. Appended to
   * `last_error` after the reason. Never page HTML, a customer's address or
   * any other personal data: the ops console displays it.
   */
  readonly detail?: string;
  /** The candidate's model spend, stored in `gen_cost_usd`. At least 0. */
  readonly costUsd: number;
  /** The candidate's build time, stored in `gen_ms` (rounded). At least 0. */
  readonly ms: number;
  /** ISO 8601. */
  readonly startedAt: string;
  /** ISO 8601. */
  readonly finishedAt: string;
  /** The gate's report for `qa_failed`, or anything the caller wants kept. An object when given. */
  readonly qaReport?: Jsonb;
  /** The candidate's plan, when the caller wants it kept. An object when given; `{}` otherwise. */
  readonly planJson?: Jsonb;
}

/**
 * The discard reason a row carries, or null when the row is not a discard.
 * For the read views: `last_error` starts with the reason by construction.
 */
export function regenerateDiscardReasonOf(row: Pick<SiteRow, "channel" | "lastError">): RegenerateDiscardReason | null {
  if (row.channel !== REGENERATE_DISCARD_CHANNEL || row.lastError === null) return null;
  const head = row.lastError.split(":", 1)[0]!.trim();
  return (REGENERATE_DISCARD_REASONS as readonly string[]).includes(head) ? (head as RegenerateDiscardReason) : null;
}

/**
 * A served site is immutable (ADR-0012 decision 2, INV-20): a tenant has at
 * most one `ready` row, and the first generation to complete keeps it. A
 * later completion for the same tenant, such as a second instance losing a
 * single-flight race (ADR-0017), is marked `superseded` and the call returns
 * the existing ready site with `inserted: false`. Nothing here replaces a
 * served site except `promote` (`SitePromoteTable`, above), the owner photo
 * re-dress; regeneration is an operator act this interface does not offer.
 *
 * Two write shapes, same rules:
 *   - one shot: `insertGeneration` and `recordFailure`, matching the file
 *     store's `writeStoredSite` and `writeFailure`;
 *   - staged: `beginGeneration` writes a `generating` row the ops console can
 *     see while the model runs, then `completeGeneration` or `failGeneration`
 *     settles that row.
 */
export interface SitesTable extends SitePromoteTable {
  /** A `generating` row with the tenant's next version. `not_found` for an unknown slug. */
  beginGeneration(slug: string, start: GenerationStart): Promise<SiteRow>;
  /**
   * Writes the pages, then flips the row to `ready`. Until the flip the row
   * reads as `generating` and `getReady` does not see it, the same "written
   * last means done" rule the file store's `generation.json` follows. The
   * site id must belong to `slug` and be `generating`, else `not_found`.
   */
  completeGeneration(slug: string, siteId: string, output: GenerationOutput): Promise<{ inserted: boolean; site: SiteRow }>;
  /** Settles a `generating` row as `qa_failed`. Same ownership check. */
  failGeneration(slug: string, siteId: string, failure: GenerationFailure): Promise<SiteRow>;
  /** `beginGeneration` then `completeGeneration`, for the one-shot store write. */
  insertGeneration(slug: string, output: GenerationOutput): Promise<{ inserted: boolean; site: SiteRow }>;
  /** `beginGeneration` then `failGeneration`, for the one-shot store write. */
  recordFailure(slug: string, failure: GenerationFailure): Promise<SiteRow>;
  /** The tenant's served (`ready`) site with its pages, or null. */
  getReady(slug: string): Promise<StoredSiteRow | null>;
  /** The tenant's newest row of any status, without pages, or null. For "is it generating". */
  getLatest(slug: string): Promise<SiteRow | null>;
  /** The newest `qa_failed` row, or null. A ready site does not hide it. */
  getLatestFailure(slug: string): Promise<SiteRow | null>;
  /**
   * CLEAR A STUCK GENERATION (sprint 2026-09-26-aa, ADR-0022 decision 6c). The
   * status move behind the generation console's clear-failed control: the
   * audited replacement for the hand-run runbook SQL an operator ran to clear a
   * stuck generation. It supersedes the tenant's blocking `qa_failed` row(s) so
   * a fresh generate-on-request is eligible again.
   *
   * A status move, not the promote: it deletes no row (the paragraph on
   * deletes stands) and never reads or rebuilds from stored inputs.
   * Concurrency rests on scoping the update to `(tenant_id, status =
   * 'qa_failed')`, the same compare-and-set the stock review moves use: a row
   * a concurrent call already moved no longer matches, so two callers cannot
   * both supersede it. `superseded` is whether a row moved; false is a clean
   * no-op (nothing failed), never an error, and an unknown slug is a no-op too.
   *
   * There is deliberately no move that supersedes a `ready` row. The retired
   * `supersedeReady` (removed sprint 2026-09-27-ff wave 3, ADR-0023 decision
   * 8) took a live site down until a fresh version passed QA. A regenerate
   * builds a candidate beside the served site and swaps it in through
   * `promote` (`promote_site`), the only sanctioned supersede of a ready row.
   * Do not add one back.
   */
  supersedeFailed(slug: string): Promise<{ superseded: boolean }>;
}

// ------------------------------------------------------------ subscriptions

/** Mirrors `src/app/_lib/billing/state.ts`; the table's CHECK carries the same five. */
export type SubscriptionState = "none" | "claimed" | "active" | "past_due" | "canceled";

/** The scalar columns, written whole by `upsert` per the state machine. */
export interface SubscriptionFields {
  readonly state: SubscriptionState;
  readonly ownerEmail: string | null;
  readonly accountId: string | null;
  readonly claimedAt: string | null;
  readonly tier: TierId | null;
  readonly startedAt: string | null;
  /** 1 to 28, per `anchorDayFrom`. */
  readonly billingAnchorDay: number | null;
  readonly currentPeriodEnd: string | null;
  readonly canceledAt: string | null;
  readonly publishedAt: string | null;
  readonly activeSessionId: string | null;
  /**
   * The subscription's own mode at the billing provider (0018,
   * `subscriptions.live`): true live, false test, null unknown. Copied by the
   * caller from the provider's `livemode` on the subscription's own objects,
   * never from the environment, the key or the host (docs/03 INV-28, sprint
   * hh ruling, the key and condition (a)). Required on every write: a whole
   * write that left it out would keep whatever the column held, so both
   * adapters refuse a missing flag rather than let the column decide. Null is
   * a real value here, "not known", and is written as null.
   */
  readonly live: boolean | null;
}

/**
 * `ReceiptLine` from the billing store, as stored in the `receipts` jsonb
 * array. One row per paid charge, each with its own mode flag. Both adapters
 * validate a row against one shared schema (`RECEIPT_ROW` in `./rules`) before
 * appending it and again when reading it back, so a row that could not be
 * read back is never written.
 */
export type ReceiptRow = CheckoutReceiptRow | InvoiceReceiptRow;

/** The first charge of a TEST checkout, as the checkout event recorded it. */
export interface CheckoutReceiptRow {
  readonly key: string;
  readonly type: "checkout.completed";
  readonly at: string;
  readonly tier: TierId;
  readonly priceUsd: number;
  readonly test: true;
  /**
   * Absent or null on a row written before the flag existed. Typed as the
   * app's `CheckoutReceiptLine` types it, but a TEST row that says `true` is a
   * contradiction and both adapters refuse it (`invalid_request`).
   */
  readonly live?: boolean | null;
}

/**
 * A paid invoice (a renewal, a recovered past-due charge, a live checkout's
 * first invoice): the amount actually paid and the tier of the invoice's own
 * price, never the tenant's current tier.
 */
export interface InvoiceReceiptRow {
  readonly key: string;
  readonly type: "invoice.paid";
  /** When the invoice was paid, an ISO instant. */
  readonly at: string;
  /** The provider's invoice id (`in_...`). */
  readonly invoiceId: string;
  /** `amount_paid`, integer minor units. */
  readonly amountPaidCents: number;
  /** Lowercase ISO 4217 code, as the provider reports it. */
  readonly currency: string;
  /** Null when the invoice's price maps to no tier. */
  readonly tier: TierId | null;
  /** The invoice's own `livemode` (true live, false test), or null unknown. Always present on the row. */
  readonly live: boolean | null;
}

export interface SubscriptionRow extends SubscriptionFields {
  readonly tenantId: string;
  readonly slug: string;
  readonly processedEventKeys: readonly string[];
  readonly receipts: readonly ReceiptRow[];
  readonly updatedAt: string;
}

export interface SubscriptionsTable {
  getBySlug(slug: string): Promise<SubscriptionRow | null>;
  /**
   * Inserts or overwrites the scalar columns. Never touches the two ledgers
   * (`processedEventKeys`, `receipts`): those are grow-only sets and move
   * only through the two append methods, so a whole-record write from one
   * instance cannot erase an event key another instance just recorded.
   * Throws `not_found` for an unknown slug.
   */
  upsert(slug: string, fields: SubscriptionFields): Promise<SubscriptionRow>;
  /**
   * Issue #298: the row and its version token, read together. The token is
   * the row's `updated_at` exactly as stored (full precision, never the
   * millisecond `updatedAt` of the row), or null when the slug has no row.
   * It is only ever handed back to `writeIfCurrent`.
   */
  getVersioned(slug: string): Promise<{ row: SubscriptionRow | null; version: string | null }>;
  /**
   * Issue #298: one atomic write of the scalar columns AND both ledgers, made
   * only if the row is still the version the caller read. A null `version`
   * means the caller saw no row and writes only if there still is none. The
   * ledgers are written whole in the same statement (they equal what the
   * caller read plus its own additions, because the version still matches),
   * so an event key is never stored without its own status. Answers
   * `written: false` when another writer got there first; the caller reloads
   * and decides again. Throws `not_found` for an unknown slug.
   */
  writeIfCurrent(
    slug: string,
    version: string | null,
    fields: SubscriptionFields,
    ledgers: { readonly processedEventKeys: readonly string[]; readonly receipts: readonly ReceiptRow[] },
  ): Promise<{ written: true; row: SubscriptionRow; version: string } | { written: false }>;
  /**
   * Idempotent by key. `appended: false` means the key was already present
   * when this call looked. Throws `not_found` when no subscription row exists
   * for the slug (upsert first).
   */
  appendProcessedEventKey(slug: string, key: string): Promise<{ appended: boolean }>;
  /** Idempotent by `receipt.key`, same contract as `appendProcessedEventKey`. */
  appendReceipt(slug: string, receipt: ReceiptRow): Promise<{ appended: boolean }>;
  /** OPS ONLY. Every subscription row, ordered by slug. */
  listForOps(): Promise<SubscriptionRow[]>;
  /**
   * Issue #38: whether another tenant of the same business holds a plan
   * (state `active` or `past_due`). Same business: an owner email equal to
   * one of `ownerEmails` (trimmed, lowercased, compared without case), or a
   * `tenants.place_id` equal to this slug's own when both are set
   * (`src/app/_lib/billing/same-business.ts`). The slug's own row never
   * counts. A cross-tenant read that answers yes or no and returns no row,
   * slug or address, so it does not widen what a tenant can see.
   */
  planHeldElsewhere(slug: string, ownerEmails: readonly string[]): Promise<boolean>;
  /**
   * Issue #85: the slugs whose `owner_email` is exactly this address (pass
   * it normalized), sorted, at most `OWNED_SLUGS_LIMIT`. The signed-out
   * `/account` form's one read. Keyed by the address, like `accounts`, and
   * returns slugs only: no row, state or other address. Its only caller mails
   * a sign-in link to that same address and shows nothing back, so it gives
   * no one a view of a tenant they could not already sign in to.
   */
  slugsOwnedBy(ownerEmail: string): Promise<string[]>;
}

/** Most slugs `slugsOwnedBy` returns. One owner with more than this is a case for a person. */
export const OWNED_SLUGS_LIMIT = 10;

// ------------------------------------------------ accounts, account_sessions

export interface AccountRow {
  /** `acct_` plus a truncated sha256 of the normalized email. */
  readonly id: string;
  readonly email: string;
  readonly createdAt: string;
}

export interface AccountInsert {
  readonly id: string;
  /** Pass the normalized address; the accounts store normalizes. Matched exactly. */
  readonly email: string;
  readonly createdAt?: string;
}

export interface AccountsTable {
  getById(id: string): Promise<AccountRow | null>;
  /** Exact match on the normalized address. */
  getByEmail(email: string): Promise<AccountRow | null>;
  /**
   * Idempotent by id. A different id carrying an address already on file
   * throws `DbError` kind `conflict` (the unique index on `lower(email)`).
   */
  insert(input: AccountInsert): Promise<{ inserted: boolean; account: AccountRow }>;
}

export interface SessionRow {
  /** A uuid. The cookie carries only this. */
  readonly id: string;
  readonly accountId: string;
  readonly email: string;
  readonly slug: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export interface SessionsTable {
  /** Idempotent by id. The account and the tenant slug must exist. */
  insert(session: SessionRow): Promise<{ inserted: boolean }>;
  /**
   * The session if it exists and `expiresAt` is after `now`, else null. A
   * malformed id (anything but a uuid) is null, not an error: a tampered
   * cookie is a signed-out visitor, not a database fault. Keyed by the id
   * alone because the id is the credential; see the module comment.
   */
  getLive(id: string, now?: Date): Promise<SessionRow | null>;
  /**
   * Sign-out. Moves `expiresAt` to `at` if that is earlier, never later, so
   * the session stops reading as live at once and the expired-session sweep
   * removes it. An update, not a delete, so the two expired-row sweeps stay
   * the only deletes in this interface. Unknown or malformed ids are a no-op.
   */
  expire(id: string, at?: Date): Promise<void>;
  /** One of the two sweeps: sessions whose `expiresAt` is at or before `now`. */
  deleteExpired(now?: Date): Promise<{ deleted: number }>;
}

// ------------------------------------------------------- ops_signin_failures

/**
 * `ops_signin_failures` (migration 0009), the operator sign-in gate's
 * failure counter. INV-28 clauses 4 and 5, ADR-0018.
 *
 * NOT TENANT SCOPED, deliberately, and not an exception to the slug rule
 * above so much as outside it: INV-28 clause 5 admits this table as "the
 * gate's own state" because it holds nothing about any customer, tenant or
 * prospect and its only possible effect is refusing a sign-in. The table has
 * two columns, `id` (identity) and `failed_at` (default `now()`), and no
 * other. Keep it that way here: no method takes or returns a value that
 * could carry an address, a user agent, a presented passphrase or a digest
 * of one, and none returns a row.
 *
 * Exactly three methods (clause 5's carve-out is closed: a fourth is a
 * compliance amendment, not a code change). The only caller is the ops
 * sign-in path, which on each POST calls `deleteExpired`, then `countSince`,
 * and `insert` only when a passphrase comparison fails below the cap.
 *
 * Every method throws `DbError` on any failure and never answers with a
 * default. A count that cannot be read is not zero and an insert that did
 * not land is not success: clause 4 says the sign-in is then refused, and
 * the caller can only do that if the failure reaches it.
 */
export interface OpsSigninFailuresTable {
  /**
   * Rows whose `failed_at` is at or after `since`; a row exactly at `since`
   * counts. The caller passes `now - OPS_SIGNIN_FAILURE_WINDOW_MS`. An
   * invalid `since` throws `invalid_request` before any query.
   */
  countSince(since: Date): Promise<number>;
  /**
   * One row, carrying no values: the table's defaults supply `id` and
   * `failed_at`, so nothing from the request can reach the row. Sent once and
   * never retried, because this insert has no client-chosen key to make a
   * repeat a no-op.
   */
  insert(): Promise<void>;
  /**
   * The other sweep: deletes rows whose `failed_at` is strictly older than
   * `OPS_SIGNIN_FAILURE_WINDOW_MS` (24 hours) before the provider's clock.
   * The horizon is the provider's constant, not a parameter, so no caller
   * can widen it into a general delete. A row exactly on the horizon is kept,
   * the mirror of `countSince` counting it.
   */
  deleteExpired(): Promise<void>;
}

// ------------------------------------------------------------------ interest

/**
 * `interest_submissions` (0007, platform-engineer, sprint 2026-09-23-l),
 * mirroring `src/app/api/interest/store.ts`'s `InterestRecord`. Each row
 * holds a real name and email address: service role only, no policies, like
 * `accounts`, and never logged.
 */
export interface InterestRow {
  readonly id: string;
  readonly businessName: string;
  readonly email: string;
  readonly city: string | null;
  /** Two letter state code (0030). Null on rows from before the form asked. */
  readonly state: string | null;
  readonly submittedAt: string;
}

export interface InterestInsert {
  /** Defaults to a fresh uuid. Idempotent by id when supplied. */
  readonly id?: string;
  readonly businessName: string;
  readonly email: string;
  readonly city?: string | null;
  readonly state?: string | null;
  readonly submittedAt: string;
}

export interface InterestTable {
  insert(input: InterestInsert): Promise<InterestRow>;
  /** OPS ONLY. Newest `submittedAt` first, id descending as the tiebreak. */
  listForOps(): Promise<InterestRow[]>;
  /** Issue #39. Whether this process may delete rows here (0034). See `RetentionPurgeCounts`. */
  canDelete(): Promise<boolean>;
  /** Issue #39. The retention purge. See `RetentionPurgeCounts`. */
  purgeSubmittedBefore(cutoff: string): Promise<RetentionPurgeCounts>;
}

// -------------------------------------------------------------- trade intake

/**
 * `trade_intake_requests` (0028, ADR-0032), one row per /start submission,
 * mirroring `src/app/_lib/intake/store.ts`'s `TradeIntakeRecord`. Each row
 * holds a real name, email and phone number: service role only, no policies,
 * the `interest_submissions` posture, and never logged. Nothing here is a
 * confirmed fact (ADR-0003, INV-9).
 *
 * `trade` is any non-empty text here, as in 0028: the trade list lives in the
 * form's schema, so a new trade needs no migration.
 */
export interface TradeIntakeRow {
  readonly id: string;
  readonly businessName: string;
  readonly trade: string;
  readonly website: string | null;
  readonly ownerName: string;
  readonly email: string;
  readonly phone: string;
  readonly acceptsTexts: boolean;
  readonly city: string;
  /** Two letter state code (0030). Null on rows from before the form asked. */
  readonly state: string | null;
  readonly towns: readonly string[];
  readonly services: readonly string[];
  readonly hours: string | null;
  readonly emergency: "yes" | "no" | null;
  readonly license: string | null;
  /**
   * 0072 (issue #484): the business street address, asked on /start and
   * required where a state rule needs it (Michigan, trades_replacement).
   * Absent (not null) on files-backend records from before it.
   */
  readonly street?: string | null;
  readonly notes: string | null;
  readonly consentEmail: boolean;
  readonly submittedAt: string;
  /**
   * 0069: set from the /start form's internal-traffic mark, so test requests
   * are not counted as demand. Absent (not false) on a row read before 0069
   * is applied, and on files-backend records from before it.
   */
  readonly isTest?: boolean;
}

export interface TradeIntakeInsert extends Omit<TradeIntakeRow, "id" | "state"> {
  /** Defaults to a fresh uuid. Idempotent by id when supplied. */
  readonly id?: string;
  readonly state?: string | null;
}

export interface TradeIntakeTable {
  insert(input: TradeIntakeInsert): Promise<TradeIntakeRow>;
  /** OPS ONLY. Newest `submittedAt` first, id descending as the tiebreak. */
  listForOps(): Promise<TradeIntakeRow[]>;
  /** Issue #39. Whether this process may delete rows here (0034). See `RetentionPurgeCounts`. */
  canDelete(): Promise<boolean>;
  /** Issue #39. The retention purge. See `RetentionPurgeCounts`. */
  purgeSubmittedBefore(cutoff: string): Promise<RetentionPurgeCounts>;
}

// ------------------------------------------------- request retention (#39)

/**
 * The retention purge on `interest_submissions` and `trade_intake_requests`
 * (issue #39, migration 0034). A request is kept 180 days from when it was
 * sent, unless its sender became a customer (docs/legal/privacy.md).
 *
 *   canDelete()  a delete that matches no row. Postgres checks the DELETE
 *                privilege before it looks for rows, so this answers false
 *                (a `refused`, 42501) while 0034 is not applied, and deletes
 *                nothing either way. Any other failure throws.
 *   purgeSubmittedBefore(cutoff)
 *                deletes every row sent before `cutoff` (an ISO time) whose
 *                email is not the owner email of a subscription that was ever
 *                paid (`CUSTOMER_SUBSCRIPTION_STATES`). Counts only: `deleted`,
 *                and `kept` for the past-cutoff rows a customer sent.
 */
export interface RetentionPurgeCounts {
  readonly deleted: number;
  readonly kept: number;
}

/** A subscription in one of these states was paid at least once, so its owner is a customer. `claimed` was never paid. */
export const CUSTOMER_SUBSCRIPTION_STATES: readonly SubscriptionState[] = ["active", "past_due", "canceled"];

// ------------------------------------------------------ outbound_suppressions

export type SuppressionReason = "unsubscribe" | "hard_bounce" | "complaint" | "operator";

export interface SuppressionInsert {
  /** The event id, preserved from the file store at backfill. */
  readonly id: string;
  /** Normalized again here with the one outbound `normalizeEmail`; idempotent. */
  readonly normalizedEmail: string;
  readonly reason: SuppressionReason;
  /** A short machine label, `^[a-z0-9][a-z0-9_.:-]{0,63}$`. */
  readonly source: string;
  readonly occurredAt: string;
}

/**
 * INV-25, ADR-0017 decision 3. Append only: there is no update or delete
 * here, and 0006 revokes both and guards them with triggers besides. There is
 * no list: INV-25 forbids releasing the list, so no read enumerates the
 * table. Every read answers a question about values the caller already holds
 * (one address, a set of event ids) or returns a count.
 */
export interface SuppressionsTable {
  /** Idempotent by id (the backfill's ignore-duplicates insert). */
  insert(event: SuppressionInsert): Promise<{ inserted: boolean }>;
  /**
   * True when any event exists for the address, after normalization. Throws
   * on any failure and never returns false for one: the caller's gate turns
   * a throw into a refused send, and a false is a mailed opt-out.
   */
  existsByNormalizedEmail(email: string): Promise<boolean>;
  /**
   * The reasons recorded for each of the addresses the caller already holds,
   * after normalization, keyed by the normalized address, unique per address
   * and in no particular order. An address with no events has no key. Throws
   * on any failure. For the owner's list of review requests (#65): one read
   * per page, never a list of addresses (only the ones asked about come back).
   */
  reasonsByNormalizedEmails(emails: readonly string[]): Promise<Map<string, SuppressionReason[]>>;
  /** Row count. The ops console's figure and half of the backfill check. */
  count(): Promise<number>;
  /**
   * The other half of the backfill check: which of these event ids (the file
   * store's) are absent from the table, sorted. Empty plus an equal `count()`
   * proves the id sets match, without the table ever listing itself.
   */
  missingIds(ids: readonly string[]): Promise<string[]>;
}

// ------------------------------------------------------------ stock_photos
//
// Migration 0011, ADR-0020 decisions 3 and 4, INV-29. Declared first by the
// platform-engineer in `src/app/_lib/media/stock-tables.ts` and
// `src/app/_lib/ops/stock-reads.ts` (sprint 2026-09-25-q wave 2a) and moved
// here verbatim in wave 2b; those two files now re-export these.

/** `stock_photos.status` (0011). */
export type StockPhotoStatus = "pending" | "approved" | "rejected" | "withdrawn";

export const STOCK_PHOTO_STATUSES: readonly StockPhotoStatus[] = ["pending", "approved", "rejected", "withdrawn"];

/**
 * The provider a library row names. Postgres holds `pexels` only (0011's
 * CHECK, scratch included). `fake` exists for the in-memory table under test
 * and nowhere else (ADR-0020 decision 4, "Fake").
 */
export type StockLibraryProvider = "pexels" | "fake";

/** ADR-0020 decision 1: one live kind. */
export type StockLibraryKind = "atmosphere";

/** One `stock_photos` row. */
export interface StockPhotoRow {
  readonly id: string;
  readonly provider: StockLibraryProvider;
  readonly providerPhotoId: string;
  /** A `PackId`. */
  readonly pack: string;
  /** `StockSubject.id` in src/lib/industry/stock-subjects.ts. */
  readonly subjectId: string;
  readonly kind: StockLibraryKind;
  /** The subject's alt template, copied at fetch. */
  readonly altText: string;
  readonly contentType: "image/jpeg" | "image/png" | "image/webp";
  readonly width: number;
  readonly height: number;
  readonly providerPageUrl: string;
  readonly photographerName: string;
  readonly photographerUrl: string;
  readonly licenseName: string;
  readonly termsUrl: string;
  readonly termsVersion: string;
  /** YYYY-MM-DD. */
  readonly termsReadOn: string;
  readonly retrievedAt: string;
  readonly sourceUrl: string;
  readonly sourceSha256: string;
  /** `stock-photos/<id>/...`, the private bucket, under this row's id. */
  readonly storagePath: string;
  readonly status: StockPhotoStatus;
  readonly reviewedAt: string | null;
  readonly reviewedBy: string | null;
  readonly reviewAttestation: string | null;
  readonly withdrawnAt: string | null;
  readonly withdrawnBy: string | null;
  /**
   * The withdraw's closed reason code (0020, docs/03 INV-29 P3 ruling SR1),
   * or null: never withdrawn, or withdrawn before 0020 recorded codes. Never
   * free text: 0020's CHECK admits the three codes only, on a withdrawn row.
   * Both adapters always set it (null when none). Optional in the type only
   * so the row literals in src/app/_lib/media/testing.ts, stock-record.test.ts
   * and scripts/screenshot-stock.tsx (platform's) still compile; once they
   * carry `withdrawReason: null` this becomes required.
   */
  readonly withdrawReason?: StockWithdrawReason | null;
  readonly createdAt: string;
}

/**
 * A new library row. There is no `status` and no review field: every row is
 * born `pending` (0011's trigger refuses anything else), so an insert cannot
 * approve (INV-29 S4). The caller mints `id` because the bytes are stored
 * under it before the row is written.
 */
export type StockPhotoInsert = Omit<
  StockPhotoRow,
  "status" | "reviewedAt" | "reviewedBy" | "reviewAttestation" | "withdrawnAt" | "withdrawnBy" | "withdrawReason" | "createdAt"
>;

/** The named operator act, recorded on the row. */
export interface StockApproval {
  readonly reviewedBy: string;
  readonly reviewedAt: string;
  /** The INV-29 bound 3 attestation, verbatim as affirmed. */
  readonly attestation: string;
}

export interface StockRejection {
  readonly reviewedBy: string;
  readonly reviewedAt: string;
}

/**
 * Why a library photo was withdrawn: the closed list of docs/03 INV-29's P3
 * ruling (SR1) and 0020's `stock_photos_withdraw_reason_code` CHECK. Each code
 * is one `reason_line` of the pinned `stock_photo_removed` notice.
 */
export type StockWithdrawReason = "broke_photo_rules" | "rights_request" | "source_removed";

export const STOCK_WITHDRAW_REASONS: readonly StockWithdrawReason[] = Object.freeze(["broke_photo_rules", "rights_request", "source_removed"]);

export interface StockWithdrawal {
  readonly withdrawnBy: string;
  readonly withdrawnAt: string;
  /**
   * The operator's code, written to `withdraw_reason` with the move. Anything
   * other than one of the three codes is `invalid_request` and nothing is
   * written. Optional only because 0020 is deliberately not required by the
   * database yet (deploy order) and existing callers predate it; the app
   * refuses a withdraw without one before calling (`parseWithdrawReason`).
   * Typed `string` so a code read from a CLI flag or a form reaches this
   * check rather than a cast; the adapters parse it against the closed list.
   */
  readonly reason?: string;
}

export interface StockPhotosTable {
  /**
   * Idempotent by (provider, providerPhotoId, pack): an existing row is left
   * untouched and returned with `inserted: false` (its id, not the input's).
   * Postgres refuses provider `fake` (`invalid_request`, 0011's CHECK).
   */
  insertPending(input: StockPhotoInsert): Promise<{ inserted: boolean; photo: StockPhotoRow }>;
  getById(id: string): Promise<StockPhotoRow | null>;
  /** The row for this provider photo in this pack, any status, or null. Fetch asks before downloading. */
  findByProviderPhoto(provider: StockLibraryProvider, providerPhotoId: string, pack: string): Promise<StockPhotoRow | null>;
  /** pending to approved. `not_found` for an unknown id, `conflict` for any other current status. */
  approve(id: string, approval: StockApproval): Promise<StockPhotoRow>;
  /** pending to rejected. Same errors. */
  reject(id: string, rejection: StockRejection): Promise<StockPhotoRow>;
  /** approved to withdrawn, keeping the approval record. Same errors. */
  withdraw(id: string, withdrawal: StockWithdrawal): Promise<StockPhotoRow>;
  /** Approved rows for a pack and kind, ordered by id. DRESS picks from these (ADR-0020 decision 3). */
  listApproved(pack: string, kind: StockLibraryKind): Promise<StockPhotoRow[]>;
  /**
   * Every library row, ordered by pack, subject id, created. Not named
   * `listForOps` because the library is not tenant data: no row here belongs
   * to a customer, so listing it whole crosses no tenant boundary.
   */
  listAll(): Promise<StockPhotoRow[]>;
}

// --------------------------------------------------- media, license 'pexels'

/** `media.review_status` for a stock row: 0011's CHECK allows only these two. */
export type StockMediaReviewStatus = "approved" | "withdrawn";

/** The slot every stock row carries (`media_stock_slot`, ADR-0020 decision 1). */
export const STOCK_MEDIA_SLOT = "stock:atmosphere";

/**
 * One tenant `media` row with license `pexels`: the library record copied
 * whole, review fields included, consent null (INV-29, ADR-0020 decision 3).
 */
export interface StockMediaRow {
  readonly id: string;
  readonly tenantId: string;
  readonly slug: string;
  readonly license: "pexels" | "fake";
  readonly slot: typeof STOCK_MEDIA_SLOT;
  readonly stockPhotoId: string;
  readonly storagePath: string;
  readonly altText: string;
  /** `media.attribution`, the credit line. */
  readonly attribution: string | null;
  readonly providerPhotoId: string;
  readonly providerPageUrl: string;
  readonly photographerName: string;
  readonly photographerUrl: string;
  readonly licenseName: string;
  readonly termsUrl: string;
  readonly termsVersion: string;
  readonly termsReadOn: string;
  readonly retrievedAt: string;
  readonly sourceUrl: string;
  readonly sourceSha256: string;
  readonly reviewStatus: StockMediaReviewStatus;
  readonly reviewedAt: string;
  readonly reviewedBy: string;
  readonly createdAt: string;
}

/** What `insertFromLibrary` writes. `license`, `slot` and a null `consent_grant_id` are the method's, not the caller's. */
export type StockMediaInsert = Omit<StockMediaRow, "id" | "tenantId" | "slug" | "slot" | "createdAt" | "reviewStatus"> & {
  readonly reviewStatus: "approved";
};

export interface StockMediaTable {
  /**
   * One tenant's stock row. Idempotent by (tenant, providerPhotoId), 0011's
   * unique index: a repeat returns the existing row with `inserted: false`.
   * `not_found` for an unknown slug. Writes license from the input
   * (`pexels`; `fake` only in the in-memory table), slot `stock:atmosphere`,
   * consent_grant_id null.
   */
  insertFromLibrary(slug: string, input: StockMediaInsert): Promise<{ inserted: boolean; media: StockMediaRow }>;
  /** This tenant's stock rows, ordered by created. */
  listBySlug(slug: string): Promise<StockMediaRow[]>;
  /**
   * The takedown flip (P3): every tenant row from this library photo moves
   * approved to withdrawn. Across tenants by design; returns a count only.
   */
  markWithdrawn(stockPhotoId: string): Promise<{ updated: number }>;
}

/** One tenant using a library photo: the takedown path's seed (P3). */
export interface StockMediaOpsRow {
  readonly slug: string;
  readonly mediaId: string;
  readonly reviewStatus: "approved" | "withdrawn";
}

/**
 * The one cross-tenant read over stock `media` rows. INV-29 condition P3,
 * ADR-0020 decision 3, the ADR-0017 fence (`listForOps` is the reserved name,
 * callable only from `src/app/_lib/ops/`, this provider, scripts and tests).
 */
export interface StockMediaOpsReads {
  /** OPS ONLY. Every tenant row made from this library photo, across tenants, ordered by slug. */
  listForOps(filter: { readonly stockPhotoId: string }): Promise<StockMediaOpsRow[]>;
}

// ------------------------------------------------------ owner photo links
//
// Migration 0012, ADR-0019 decisions 1, 3, 4 and 5; INV-1 (amendment
// 2026-09-25, the site_photos class), INV-14 (ruling 2026-09-25). Declared
// first by the platform-engineer in `src/app/_lib/photos/tables.ts` (sprint
// 2026-09-25-r, slice A) and moved here verbatim; that file re-exports these.
//
// TENANT KEYS: every method that reads or writes one tenant's rows takes the
// slug as a required argument. The one lookup without a slug is
// `photoRequests.getByTokenSha256`, keyed by the credential's digest alone,
// the same shape as `sessions.getLive(id)`: the digest is the key, and the
// row it returns names the tenant every later call must pass. None of the
// three namespaces has a delete: a dead link is a record, the consent ledger
// is append only (ADR-0004), and an owner photo leaves by `markWithdrawn`.

/** One `photo_requests` row. Never carries the digest or the retired plaintext. */
export interface PhotoRequestRow {
  readonly id: string;
  readonly tenantId: string;
  readonly slug: string;
  /** The industry pack whose slots the link asks for, fixed at mint. */
  readonly pack: string;
  /** The claimed account the link was minted for. */
  readonly accountId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly maxPhotos: number;
  /** The owner tapped I'm done (0002's `completed_at`). */
  readonly completedAt: string | null;
  readonly revokedAt: string | null;
  readonly supersededAt: string | null;
  /** The grant the most recent Agree tap wrote; null until the first. */
  readonly consentGrantId: string | null;
}

export interface PhotoRequestMint {
  readonly id: string;
  readonly pack: string;
  readonly accountId: string;
  readonly tokenSha256: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly maxPhotos: number;
}

export interface PhotoRequestsTable {
  /**
   * Marks every open link for the slug superseded (`supersededAt =
   * input.createdAt`), then inserts the new one. `not_found` for an unknown
   * slug; `conflict` when a concurrent mint won the one-open-link index
   * (0012), which a caller may retry.
   */
  mint(slug: string, input: PhotoRequestMint): Promise<{ request: PhotoRequestRow; superseded: number }>;
  /** The row whose digest this is, in any state, or null. */
  getByTokenSha256(tokenSha256: string): Promise<PhotoRequestRow | null>;
  /**
   * Points the link at a grant this tenant just recorded for it. The
   * database refuses a grant of another tenant, class or method, or one not
   * naming this link (0012's guard). `not_found` for an unknown link.
   */
  attachGrant(slug: string, requestId: string, grantId: string): Promise<PhotoRequestRow>;
  /** Sets `completedAt` once; a second call returns the row unchanged. */
  markDone(slug: string, requestId: string, at: string): Promise<PhotoRequestRow>;
  /** Revokes every open link for the slug; the count, never rows. */
  revokeOpen(slug: string, at: string): Promise<{ revoked: number }>;
}

export const SITE_PHOTOS_CLASS = "site_photos";
export const PHOTO_LINK_METHOD = "photo_link";

/** A `consent_grants` row of class `site_photos`, method `photo_link`. */
export interface SitePhotoGrantRow {
  readonly id: string;
  readonly tenantId: string;
  readonly slug: string;
  readonly class: typeof SITE_PHOTOS_CLASS;
  readonly method: typeof PHOTO_LINK_METHOD;
  /** `photo_link:<request id> account:<account id>` (ADR-0019 decision 4). */
  readonly grantedBy: string;
  readonly grantedAt: string;
  /** The exact rendered wording and its version, as `consentEvidence` writes it. */
  readonly evidence: string;
  readonly revokedAt: string | null;
}

export interface SitePhotoGrantInsert {
  readonly id: string;
  readonly grantedBy: string;
  readonly grantedAt: string;
  readonly evidence: string;
}

/**
 * Append only, as the ledger is (ADR-0004): an insert and a read. The class
 * and method are fixed by the table, never passed by a caller, so this
 * surface cannot write a Google `media` grant or any other class.
 */
export interface SitePhotoGrantsTable {
  insert(slug: string, input: SitePhotoGrantInsert): Promise<SitePhotoGrantRow>;
  getById(slug: string, id: string): Promise<SitePhotoGrantRow | null>;
}

export type OwnerReviewStatus = "pending" | "approved" | "rejected" | "withdrawn";

/** A `media` row with `license = 'owner_upload'`. */
export interface OwnerMediaRow {
  readonly id: string;
  readonly tenantId: string;
  readonly slug: string;
  readonly slot: string;
  /** `owner-photos/<tenant id>/<media id>/master.jpg`, 0012's CHECK. */
  readonly storagePath: string;
  readonly altText: string;
  readonly license: "owner_upload";
  readonly reviewStatus: OwnerReviewStatus;
  /** The operator act that last moved `reviewStatus` (a withdraw, in slice A), or null. */
  readonly reviewedAt: string | null;
  readonly reviewedBy: string | null;
  /** The grant in force at upload. Never rewritten (INV-14 ruling 2026-09-25, re-consent rule 3). */
  readonly consentGrantId: string;
  readonly photoRequestId: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly contentSha256: string;
  readonly clientUploadId: string | null;
  readonly createdAt: string;
}

export interface OwnerMediaInsert {
  readonly id: string;
  readonly slot: string;
  readonly storagePath: string;
  readonly altText: string;
  readonly consentGrantId: string;
  readonly photoRequestId: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly contentSha256: string;
  readonly clientUploadId: string | null;
}

export interface OwnerMediaTable {
  /**
   * Inserts a pending owner photo (`exif_stripped` true, license
   * `owner_upload`). Idempotent by (tenant, contentSha256): an existing row
   * is returned with `inserted: false`. 0012's trigger refuses a dead link,
   * a grant that is not the link's current one, and any cap (24 per link, 3
   * per slot, 60 live per tenant) as `refused`.
   */
  insertPending(slug: string, input: OwnerMediaInsert): Promise<{ inserted: boolean; media: OwnerMediaRow }>;
  findByContentSha256(slug: string, contentSha256: string): Promise<OwnerMediaRow | null>;
  getById(slug: string, id: string): Promise<OwnerMediaRow | null>;
  /**
   * The operator withdraw (U2): `reviewStatus` to `withdrawn`, terminal, with
   * who and when in `reviewedBy` and `reviewedAt`. A row already withdrawn is
   * returned unchanged. `not_found` for an unknown id or another tenant's.
   */
  markWithdrawn(slug: string, id: string, act: { readonly withdrawnBy: string; readonly at: string }): Promise<OwnerMediaRow>;
  /** Every photo one link accepted, oldest first. */
  listByRequest(slug: string, requestId: string): Promise<OwnerMediaRow[]>;
  /** Owner photos pending or approved for the tenant, the 60 cap's count. */
  countLive(slug: string): Promise<number>;
}

// ------------------------------------------ owner photo review (slice B)
//
// ADR-0019 decision 6, sprint 2026-09-25-s. Declared first by the
// platform-engineer in `src/app/_lib/photos/review-tables.ts` and
// `src/app/_lib/ops/uploads-reads.ts` and moved here verbatim; those files
// re-export these. 0012 already allows the moves (its guard freezes
// provenance and makes withdrawn terminal; the review columns are 0011's).

export interface OwnerReviewAct {
  /** The operator's own name, never a role word (the CLI refuses those). */
  readonly reviewedBy: string;
  readonly at: string;
}

export interface OwnerMediaReviewTable {
  /**
   * `pending` to `approved`, recording who and when. A row already approved
   * is returned unchanged. `not_found` for an unknown id or another
   * tenant's; `conflict` from rejected or withdrawn.
   */
  approve(slug: string, id: string, act: OwnerReviewAct): Promise<OwnerMediaRow>;
  /**
   * `pending` to `rejected`. A row already rejected is returned unchanged.
   * `not_found` as above; `conflict` from approved (an approved photo may be
   * on a site: that is a withdraw) or withdrawn.
   */
  reject(slug: string, id: string, act: OwnerReviewAct): Promise<OwnerMediaRow>;
  /** The tenant's owner photos in one review status, oldest first. */
  listByStatus(slug: string, status: OwnerReviewStatus): Promise<OwnerMediaRow[]>;
}

/**
 * One row of the operator's uploads view. What review needs as text and
 * nothing that reaches the bytes: no storage path, no content digest, no
 * grant evidence.
 */
export interface OwnerUploadOpsRow {
  readonly slug: string;
  readonly mediaId: string;
  readonly slot: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly reviewStatus: OwnerReviewStatus;
  readonly photoRequestId: string;
  readonly createdAt: string;
}

/**
 * The one cross-tenant read over owner photos, for `/ops/uploads`. ADR-0019
 * decision 6, INV-28 clause 5, the ADR-0017 fence (`listForOps` is the
 * reserved name, callable only from `src/app/_lib/ops/`, this provider,
 * scripts and tests).
 */
export interface OwnerMediaOpsReads {
  /** OPS ONLY. Every tenant's owner photos in one review status, ordered by slug, then oldest first. */
  listForOps(filter: { readonly reviewStatus: OwnerReviewStatus }): Promise<OwnerUploadOpsRow[]>;
}

// ------------------------------------------- action_log, class site_photos
//
// INV-1 amendment 2026-09-25 ("each promote that places or removes owner
// photos writes one action_log row on the site_photos grant in force"),
// INV-2. `consent_grant_id` is NOT NULL by 0001, and 0001's trigger makes
// `notified_at` the one column that may change, once, from null. The class is
// fixed by the namespace, never passed, so this surface cannot write a Google
// action. The database does not tie an action's class to its grant's class or
// tenant, so the provider checks both on insert and refuses otherwise.

export const SITE_PHOTOS_ACTION_CLASS = "site_photos";

/**
 * Every value of the `action_class` enum `action_log.class` is typed by:
 * 0001's five Google Business Profile classes, 0012's `site_photos`, 0046's
 * `site_reviews`, 0049's `call_recording` (issue #11) and 0052's
 * `sms_owner_alerts` (issue #68), in enum order. The unnotified read (`listForOps` below) returns rows of all of
 * them, because INV-2 and INV-8 amendment 2026-09-27c O6 cover every
 * `action_log` row, not one class (INV-28 wave 3 condition W2).
 * `action-log-classes.test.ts` derives the enum from `supabase/migrations/`
 * and fails when a migration adds a value this list lacks, and the scratch
 * run compares it to `enum_range(null::action_class)`. A class the database
 * returns that is not here fails the read as `malformed_response`; it is
 * never dropped.
 */
export const ACTION_LOG_CLASSES = ["posts", "reviews", "profile_info", "listings", "media", SITE_PHOTOS_ACTION_CLASS, "site_reviews", "call_recording", "sms_owner_alerts"] as const;

/** One `action_class` value. */
export type ActionLogClass = (typeof ACTION_LOG_CLASSES)[number];

/** The one action this sprint writes: a promote that changed which owner photos a site shows. */
export const SITE_PHOTOS_PROMOTE_ACTION = "site_photos.promote";

/** An `action_log` row of class `site_photos`. */
export interface SitePhotoActionRow {
  readonly id: string;
  readonly tenantId: string;
  readonly slug: string;
  /** NOT NULL (0001). The site_photos grant the photos were sent under. */
  readonly consentGrantId: string;
  readonly class: typeof SITE_PHOTOS_ACTION_CLASS;
  readonly action: string;
  readonly target: string | null;
  readonly payload: Jsonb;
  readonly performedAt: string;
  /** INV-2: stamped when the owner's email is handed to the provider. */
  readonly notifiedAt: string | null;
}

export interface SitePhotoActionInsert {
  readonly id: string;
  readonly consentGrantId: string;
  readonly action: string;
  readonly target: string | null;
  readonly payload: Jsonb;
  readonly performedAt: string;
}

export interface SitePhotoActionsTable {
  /**
   * Refused unless the grant is a site_photos grant of this tenant: an
   * unknown grant is `constraint` (0001's foreign key, 23503), a grant of
   * another tenant or class is `refused`. A repeated id is `conflict`.
   * `not_found` for an unknown slug. Never an upsert: action_log is append
   * only, so a retried insert whose first attempt landed reads as `conflict`
   * and the caller re-reads by `listBySlug`.
   */
  insert(slug: string, input: SitePhotoActionInsert): Promise<SitePhotoActionRow>;
  /** `notifiedAt` from null to `at`, once; a row already notified is returned unchanged. */
  markNotified(slug: string, id: string, at: string): Promise<SitePhotoActionRow>;
  /** The tenant's site_photos actions, oldest first. */
  listBySlug(slug: string): Promise<SitePhotoActionRow[]>;
}

/**
 * One `action_log` row, of any class, as the operator console's unnotified
 * alert sees it (INV-14 B3, the 36-hour INV-2 check). Exactly the fields
 * INV-8 amendment 2026-09-27c condition O2 lets an ops alert carry, and O6
 * lets this read return: the row id, the tenant slug, the action class and
 * the time. No payload, no action label, no target, no grant, no tenant id,
 * never an address.
 */
export interface ActionLogOpsRow {
  /** The action_log row id. */
  readonly id: string;
  readonly slug: string;
  readonly class: ActionLogClass;
  /** `action_log.performed_at`, ISO. */
  readonly performedAt: string;
}

/**
 * @deprecated The read now returns every class (W2); use `ActionLogOpsRow`.
 * Kept so `src/app/_lib/ops/unnotified.ts` compiles unchanged.
 */
export type SitePhotoActionOpsRow = ActionLogOpsRow;

/**
 * The one fenced cross-tenant read of `action_log`. It lives on
 * `sitePhotoActions` because that was the first class written and the app's
 * loader reaches it here; it is not filtered to that class. Named
 * `listForOps` so the ADR-0017 fence scan (src/app/_lib/ops/fence.test.ts,
 * which reserves exactly that name) keeps it out of every route, page and
 * component: a caller outside src/app/_lib/ops/ fails the scan.
 */
export interface SitePhotoActionsOpsReads {
  /**
   * OPS ONLY, read only. Every tenant's `action_log` row of EVERY class in
   * `ACTION_LOG_CLASSES` (INV-2, O6, INV-28 wave 3 condition W2) whose owner
   * notice has not been stamped (`notified_at` null) and that was performed
   * strictly before `performedBefore` (an ISO instant; anything else is
   * `invalid_request`), oldest first, then by id. `unnotified: true` is
   * required so the filter reads at the call site and the method cannot be
   * widened by omission. There is no class argument on purpose: a narrower
   * read is how a Phase 3 Google-class row would go unalerted.
   */
  listForOps(filter: { readonly unnotified: true; readonly performedBefore: string }): Promise<ActionLogOpsRow[]>;
}

// ------------------------------------------------------ magic link uses
//
// Migration 0015, INV-28 ruling 2026-09-27 ("The magic link made single use
// in wave 2"). Not tenant data: a row names no customer, tenant or address,
// only the SHA-256 of a used sign-in token. Service role holds insert and
// select and nothing else, so a use can never be undone by the app.

/**
 * The record of used sign-in links. The shape is the app's
 * `MagicLinkUsesTable` (src/app/_lib/accounts/magic-link-use.ts), which reads
 * this namespace off `Db` by name.
 */
export interface MagicLinkUsesTable {
  /**
   * Inserts `(token_hash, expires_at)`, on conflict do nothing, as one
   * statement. Resolves true when this call inserted the row (first use) and
   * false when the hash was already there (any later use), so two racing
   * consumes of one link cannot both be true. `tokenHash` must be 64
   * lowercase hex characters and `expiresAt` an ISO instant; anything else is
   * `invalid_request` and nothing is written. Fails closed: a lost answer on a
   * retried attempt reads the first attempt's row as a use and resolves false,
   * never true twice.
   */
  consume(tokenHash: string, expiresAt: string): Promise<boolean>;
  /**
   * The daily throttle sweep (0068, `src/app/_lib/leads/throttle-sweep.ts`):
   * deletes every row whose `expires_at` is at or before `now` (an ISO
   * instant) and resolves how many went. Takes no key from a caller. A token
   * past its own expiry is refused before this table is read, so no sign-in
   * answer changes. Anything but a valid instant is `invalid_request` and
   * nothing is deleted.
   */
  deleteExpired(now: string): Promise<number>;
}

// ---------------------------------------------------------- preview purge
//
// Migration 0019, ADR-0014 condition 2, INV-10. One RPC to
// `purge_unclaimed_previews(p_execute, p_limit)`. The deletion is the
// database's, behind `tenants_purge_guard`; this interface adds no delete of
// its own. The shape is the app's `PreviewPurgeTable`
// (src/app/_lib/sites/purge.ts), which reads this namespace off `Db` by name;
// `preview-purge.test.ts` holds the two assignable.

export type PreviewPurgeOutcome = "would_purge" | "purged" | "skipped" | "failed";

/** The default and the ceiling 0019 accepts for `p_limit`. */
export const PREVIEW_PURGE_LIMIT_DEFAULT = 25;
export const PREVIEW_PURGE_LIMIT_MAX = 500;

/** One candidate the function considered. `reasons`: blocker labels (skipped), `sqlstate:<code>` (failed), else empty. */
export interface PreviewPurgeRow {
  readonly tenantId: string;
  readonly slug: string;
  /** ISO instant. */
  readonly purgeAfter: string;
  readonly outcome: PreviewPurgeOutcome;
  readonly reasons: readonly string[];
}

export interface PreviewPurgeArgs {
  /** Deletes only when exactly `true`. Absent, false, or anything else is a dry run. */
  readonly execute?: boolean;
  /** Candidates considered, an integer 1 to 500; default 25. Anything else is `invalid_request` and nothing runs. */
  readonly limit?: number;
}

export interface PreviewPurgeTable {
  /**
   * A dry run (the default) reads through a read-only transaction and writes
   * nothing, so the database itself refuses any write it might attempt; it
   * is repeat safe and retried like any read. An execute is one POST, never
   * retried: after a lost answer, run a dry run to see what remains. A
   * trigger refusal inside the run comes back as a row with outcome
   * `failed` and a `sqlstate:` reason, never as `purged`; a dry run that
   * claims `purged` or `failed` is refused as `malformed_response`.
   */
  run(args?: PreviewPurgeArgs): Promise<readonly PreviewPurgeRow[]>;
}

// ------------------------------------------------------ fixture purge (#96)
//
// Migration 0038. One RPC to `purge_allowlisted_fixtures(p_execute, p_slugs)`,
// the operator's path for the nine fixture tenants Brendan approved on #96.
// The allowlist, the keep list and the settle-roofing attestation exception
// are the database's; this interface adds no delete of its own.

export type FixturePurgeOutcome = "would_purge" | "purged" | "skipped" | "refused" | "absent" | "failed";

/** One slug the function considered. `tenantId` is null when no tenant row was read (refused, absent). */
export interface FixturePurgeRow {
  readonly slug: string;
  readonly tenantId: string | null;
  readonly outcome: FixturePurgeOutcome;
  /**
   * `keep` or `not_allowlisted` (refused); `already_purged` or `not_found`
   * (absent); blocker labels (skipped); `exception:fact_attestations:<n>`
   * (the settle exception, would_purge or purged); `sqlstate:<code>` (failed).
   */
  readonly reasons: readonly string[];
}

export interface FixturePurgeArgs {
  /** Deletes only when exactly `true`. Absent, false, or anything else is a dry run. */
  readonly execute?: boolean;
  /** Slugs to consider; absent means the whole allowlist. Each a lowercase slug, at most 20. */
  readonly slugs?: readonly string[];
}

export interface FixturePurgeTable {
  /**
   * A dry run (the default) is a GET, read only and repeat safe. An execute
   * is one POST, never retried; with any kept or unlisted slug in it the
   * database refuses the whole call and deletes nothing.
   */
  run(args?: FixturePurgeArgs): Promise<readonly FixturePurgeRow[]>;
}

// ------------------------------------------------------- fact confirmation
//
// Migration 0021, compliance item L10-kk2, INV-9, ADR-0004's ledger
// discipline. Tenant data: every method takes the slug and touches that
// tenant's rows only. The shapes are the app's `FactAttestationsTable` and
// `FactCorrectionsTable` (src/app/_lib/sites/attestations.ts), which reads
// both namespaces off `Db` by name; `fact-confirm-fake.test.ts` holds the two
// assignable and pins the key list to the app's and to 0021's CHECKs.
//
// Neither namespace stores a fact's value. An attestation carries the sha256
// of the value the owner confirmed and nothing else about it; the insert
// shape is strict, so an extra property (a value, say) is refused, not
// dropped. Neither namespace can delete: both tables are append-only in the
// schema, and the one change a correction admits is its resolution, once.

/** 0021's field list plus 0022's `practiceArea` and 0074's `townEvidence`, in the app's display order. Every `BusinessFacts` key except `tenantId` and `sample`. */
export const FACT_CONFIRM_FIELDS = [
  "displayName",
  "legalName",
  "phone",
  "email",
  "street",
  "city",
  "region",
  "postalCode",
  "serviceArea",
  "hours",
  "services",
  "description",
  "yearFounded",
  "licenses",
  "insuranceLiability",
  "certifications",
  "warranty",
  "financing",
  "responsePromise",
  "freeOffers",
  "acceptsTexts",
  "diagnosticFee",
  "jobsCompleted",
  "priceRanges",
  "priceDrivers",
  "differentiators",
  "methodology",
  "people",
  "brands",
  "insuranceAccepted",
  "specialties",
  "gallery",
  "practiceArea",
  "townEvidence",
] as const;

export type FactConfirmField = (typeof FACT_CONFIRM_FIELDS)[number];

/** 0021's cap on a correction's note, in characters. */
export const FACT_CORRECTION_NOTE_MAX = 1000;

export const FACT_CORRECTION_RESOLUTIONS = ["facts_updated", "no_change_needed"] as const;
export type FactCorrectionResolution = (typeof FACT_CORRECTION_RESOLUTIONS)[number];

/**
 * The sources written to `fact_corrections.verified_source` (docs/03 rulings
 * kk27 item 2 and kk28): the one source an operator checked before setting a
 * practice area, by name, never page content or free text. State-neutral
 * since 0031 (issue #40). The same list as the app's `PRACTICE_AREA_SOURCES`,
 * pinned by `fact-confirm-fake.test.ts`.
 */
export const FACT_CORRECTION_VERIFIED_SOURCES = [
  "own website",
  "State bar directory",
  "State insurance regulator lookup",
  "FINRA BrokerCheck",
  "SEC adviser search",
  "State licensing agency lookup",
] as const;
export type FactCorrectionVerifiedSource = (typeof FACT_CORRECTION_VERIFIED_SOURCES)[number];

/**
 * The Michigan names 0023 shipped with and the name each reads as. 0031's
 * CHECK still admits them so rows stored before it stay valid; the adapter
 * maps them on read and never writes them. The same map as the app's
 * `LEGACY_PRACTICE_AREA_SOURCES`.
 */
export const FACT_CORRECTION_LEGACY_SOURCES = {
  "State Bar of Michigan directory": "State bar directory",
  "DIFS licence lookup": "State insurance regulator lookup",
  LARA: "State licensing agency lookup",
} as const satisfies Record<string, FactCorrectionVerifiedSource>;

/**
 * 0031's closed CHECK on `fact_corrections.verified_source`, in its order:
 * the written list, then the legacy names. Pinned by `fact-confirm-fake.test.ts`.
 */
export const FACT_CORRECTION_STORED_SOURCES = [
  ...FACT_CORRECTION_VERIFIED_SOURCES,
  "State Bar of Michigan directory",
  "DIFS licence lookup",
  "LARA",
] as const;
export type FactCorrectionStoredSource = (typeof FACT_CORRECTION_STORED_SOURCES)[number];

/** A stored source, legacy or current, as the current name. */
export function currentVerifiedSource(stored: FactCorrectionStoredSource): FactCorrectionVerifiedSource {
  return (FACT_CORRECTION_LEGACY_SOURCES as Record<string, FactCorrectionVerifiedSource>)[stored] ?? (stored as FactCorrectionVerifiedSource);
}

/** One `fact_attestations` row of a confirmation, as written. */
export interface FactAttestationInsert {
  /** A lowercase uuid shared by every row of one confirmation. */
  readonly confirmationId: string;
  /** sha256 of the canonical facts the owner was shown, shared by every row. */
  readonly factsVersion: string;
  readonly field: FactConfirmField;
  /** This path records operator provenance only (PV3); never a Google value. */
  readonly provenance: "operator";
  /** No Places suggestion is shown on this path (INV-21). */
  readonly suggestionShown: false;
  readonly suggestionMatch: "no_suggestion_shown";
  /** sha256 of the fact's canonical value. Never the value. */
  readonly confirmedValueSha256: string;
  readonly attestationWording: string;
  /** The signed-in owner's account id. */
  readonly actor: string;
  /** ISO instant; every row of one confirmation carries the same one. */
  readonly createdAt: string;
}

export interface FactAttestationRow extends FactAttestationInsert {
  readonly id: string;
}

export interface FactAttestationsTable {
  /**
   * Inserts every row of one confirmation as ONE PostgREST request: a single
   * bulk INSERT, which PostgREST runs as one statement in one transaction, so
   * a row the schema refuses aborts every row with it. All or none. Refused
   * with `invalid_request` before any request when the rows are empty, name
   * two confirmation ids, versions, actors, times or wordings, name a field
   * twice or outside 0021's list, or carry any property beyond the insert
   * shape. `not_found` for an unknown slug. Repeat safe: the ids are minted
   * here and the insert ignores duplicates, so a retried request whose first
   * attempt landed changes nothing and still resolves.
   */
  insertConfirmation(slug: string, rows: readonly FactAttestationInsert[]): Promise<void>;
  /**
   * This tenant's rows that carry a `facts_version` (the CONFIRM wizard's
   * rows carry none and never appear), oldest first: by `createdAt`, then
   * confirmation id, then the field's position in `FACT_CONFIRM_FIELDS`. An
   * unknown slug is an empty list.
   */
  listBySlug(slug: string): Promise<FactAttestationRow[]>;
}

/**
 * Issue #227: the street address (and, when missing, the city and ZIP) the
 * signed-in owner typed on /account because a state license rule needs it.
 * Issue #487 adds the owner's town page entries (`townEvidence`).
 * Stored as a `fact_attestations` row of 0001's own shape: provenance
 * `typed`, no suggestion, no `facts_version` and no `confirmation_id`, so it
 * is never read as a confirmation of the site's facts (`listBySlug` above
 * skips every row without a version). Never the value: its sha256 only.
 */
export const OWNER_ENTERED_FACT_FIELDS = ["street", "city", "postalCode", "townEvidence"] as const;
export type OwnerEnteredFactField = (typeof OWNER_ENTERED_FACT_FIELDS)[number];

export interface OwnerEnteredFactInsert {
  readonly field: OwnerEnteredFactField;
  /** The owner typed it. Never adopted from a suggestion, never a discovery guess. */
  readonly provenance: "typed";
  readonly suggestionShown: false;
  readonly suggestionMatch: "no_suggestion_shown";
  /** sha256 of the value as saved. Never the value. */
  readonly confirmedValueSha256: string;
  /** The exact words shown beside the field, verbatim. */
  readonly attestationWording: string;
  /** The signed-in owner's account id. */
  readonly actor: string;
  readonly createdAt: string;
}

export interface OwnerEnteredFactRow extends OwnerEnteredFactInsert {
  readonly id: string;
}

export interface OwnerEnteredFactsTable {
  /** Every row of one save in one statement: all or none. `not_found` for an unknown slug. */
  insert(slug: string, rows: readonly OwnerEnteredFactInsert[]): Promise<void>;
  /** This tenant's owner-typed rows (provenance `typed`, no version, an actor), oldest first. Unknown slug: empty. */
  listBySlug(slug: string): Promise<OwnerEnteredFactRow[]>;
}

export interface FactCorrectionInsert {
  readonly factsVersion: string;
  /** Distinct fields from 0021's list; may be empty when the note says something. */
  readonly fields: readonly FactConfirmField[];
  /** For the operator only. At most `FACT_CORRECTION_NOTE_MAX` characters. */
  readonly note: string;
  /** The signed-in owner's account id. */
  readonly reportedBy: string;
  readonly reportedAt: string;
}

export interface FactCorrectionResolveAct {
  readonly resolvedBy: string;
  readonly resolvedAt: string;
  readonly resolution: FactCorrectionResolution;
  /**
   * 0023: the source the operator checked, from the closed list. Recorded
   * only by the update that resolves the report; a report already resolved
   * takes no source afterwards (a different act, so `conflict`).
   */
  readonly verifiedSource?: FactCorrectionVerifiedSource;
}

export interface FactCorrectionRow extends FactCorrectionInsert {
  readonly id: string;
  readonly resolvedAt: string | null;
  readonly resolvedBy: string | null;
  readonly resolution: FactCorrectionResolution | null;
  /** Present only on a report resolved with a source (0023); absent otherwise, so a row without one reads as it did before 0023. */
  readonly verifiedSource?: FactCorrectionVerifiedSource;
}

export interface FactCorrectionsTable {
  /**
   * One row, open. `invalid_request` for a bad shape (an unknown or repeated
   * field, a note over the cap, a report that names no field and says
   * nothing, a bad version or time), `not_found` for an unknown slug. Repeat
   * safe the same way `insertConfirmation` is.
   */
  insert(slug: string, input: FactCorrectionInsert): Promise<FactCorrectionRow>;
  /** This tenant's corrections, oldest first (`reportedAt`, then id). An unknown slug is an empty list. */
  listBySlug(slug: string): Promise<FactCorrectionRow[]>;
  /**
   * Sets the resolution once, as one conditional update (open rows of this
   * tenant only). `not_found` for an unknown slug, a malformed id, an unknown
   * id, or another tenant's id: the three are indistinguishable on purpose.
   * `conflict` for a correction already resolved by a different act. The
   * same act replayed (a retried request whose first attempt landed) returns
   * the stored row: it is one resolution, not a second. The act's
   * `verifiedSource` is part of the act, so a source offered for a report
   * already resolved without that source is a `conflict`. `invalid_request`
   * for a bad act (a source outside 0023's list included), before any request.
   */
  resolve(slug: string, id: string, act: FactCorrectionResolveAct): Promise<FactCorrectionRow>;
}

// --------------------------------------------------------------- site leads
//
// Migration 0025 (ADR-0028 decision 4; compliance ll1 Part 2, LF1 to LF10
// and retention). The shape is the app's `LeadStore`
// (src/app/_lib/leads/store.ts), which reads `Db.siteLeads` by name;
// `site-leads-fake.test.ts` holds the two assignable. Every method is keyed by
// tenant slug except `countAllSince`, `opsCounts` and `unnotifiedSummary`,
// which return counts (and one age) only. Two methods return a request's
// contents, both tenant-keyed: `getForDelivery`, for composing the owner's
// email, and `listForTenant`, the owner's own list (INV-27). LF7 fences every
// module outside the readers from these names.

/**
 * The pack CHECK: every pack but medical_dental (LF4). 0025 set the first
 * five; 0063 (issue #178) adds apparel_print for custom order requests, whose
 * `extra` carries the order fields (`CUSTOM_ORDER_EXTRA_KEYS`). Until 0063 is
 * applied the database refuses an apparel_print row, and the endpoint answers
 * "not sent", so nothing is half stored.
 */
export const SITE_LEAD_PACKS = ["trades_emergency", "trades_replacement", "showroom_retail", "auto_marine", "professional_b2b", "apparel_print"] as const;

/** 180 days, 0025's default and ceiling for `purge_after` after receipt. */
export const SITE_LEAD_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

export interface SiteLeadInsert {
  readonly pack: PackId;
  /** sha256 hex of the labels and consent line the visitor saw. */
  readonly formVersion: string;
  readonly name: string;
  readonly phone: string;
  readonly email: string | null;
  readonly message: string | null;
  /** The pack's optional extra field, by its `LEAD_EXTRA_FIELDS` key; for apparel_print, the order fields (`CUSTOM_ORDER_EXTRA_KEYS`). */
  readonly extra: Readonly<Record<string, string>>;
  readonly receivedAt: Date;
}

export interface SiteLeadsTable {
  /**
   * Stores one request for the tenant at `slug`, with purge_after at
   * receivedAt plus 180 days. `invalid_request`, before any request, for
   * anything 0025 would refuse (medical_dental, a bad form version, a name,
   * phone, email, message or extra field out of bounds, a NUL, a bad time);
   * `not_found` for an unknown slug. Repeat safe: the id is minted here and a
   * replayed request inserts nothing.
   */
  insert(slug: string, lead: SiteLeadInsert): Promise<void>;
  /** The owner's count: this tenant's rows received in [from, to), minus those marked not a request. An unknown slug is 0. */
  countForTenant(slug: string, range: { from: Date; to: Date }): Promise<number>;
  /** Across tenants, COUNT ONLY: rows received at or after `since`. */
  countAllSince(since: Date): Promise<number>;
  /** Across tenants, COUNTS ONLY. `pastPurge` is rows whose purge_after is at or before `now`. */
  opsCounts(now: Date): Promise<{ stored: number; unnotified: number; pastPurge: number }>;
  /** Moves this tenant's purge_after to `purgeAfter` where that is earlier; never later. Rows changed; an unknown slug is 0. */
  shortenRetention(slug: string, purgeAfter: Date): Promise<number>;
  /** Deletes every row whose purge_after is at or before `now`. Rows deleted. */
  deleteExpired(now: Date): Promise<number>;

  // ---- delivery (LF3; compliance ll4 switch-on item 1), the app's `LeadDeliveryStore`

  /** Stores one request, as `insert`, and returns its id (minted here, so a replayed request returns the same id and stores one row). */
  insertReturningId(slug: string, lead: SiteLeadInsert): Promise<string>;
  /**
   * The ONE read that returns a request's contents: one of this tenant's
   * requests with its delivery state, for composing the owner's email and
   * nothing else. Null when the id is malformed or not this tenant's.
   */
  getForDelivery(slug: string, id: string): Promise<SiteLeadForDelivery | null>;
  /** This tenant's undelivered ids with fewer than `maxAttempts` attempts, received before `receivedBefore`, oldest first. Ids only. */
  listUndelivered(slug: string, opts: { maxAttempts: number; receivedBefore: Date }): Promise<string[]>;
  /**
   * One attempt: notify_attempts plus one (held at 0025's ceiling of 10), and
   * notified_at = `at` when delivered. Only while notified_at is null. False
   * when the row is gone, not this tenant's, or already notified.
   */
  recordAttempt(slug: string, id: string, delivered: boolean, at: Date): Promise<boolean>;
  /** Across tenants, COUNT AND AGE ONLY: undelivered rows and the oldest one's receipt time. */
  unnotifiedSummary(): Promise<{ count: number; oldestReceivedAt: string | null }>;

  // ---- the owner's requests (INV-27; compliance ll2 condition 5), the app's `LeadOwnerStore`

  /** This tenant's requests, newest first, every field the visitor gave and the owner's mark. An unknown slug is []. */
  listForTenant(slug: string): Promise<SiteLeadOwnerRow[]>;
  /** Deletes one of this tenant's requests. False when the id is malformed or not this tenant's. */
  deleteForTenant(slug: string, id: string): Promise<boolean>;
  /** Marks one of this tenant's requests not a request (now), or clears the mark. False when the id is not this tenant's. */
  setNotRequest(slug: string, id: string, notRequest: boolean): Promise<boolean>;
  /**
   * Deletes every request on this one tenant from the requester matched by
   * phone digits or email case-folded. Returns a COUNT only. `invalid_request`
   * for a match that names neither a phone with a digit nor an email.
   */
  deleteForRequester(slug: string, match: { phone?: string; email?: string }): Promise<number>;
}

/** One request as its own owner sees it (INV-27), as `listForTenant` returns it. */
export interface SiteLeadOwnerRow {
  readonly id: string;
  readonly receivedAt: string;
  readonly name: string;
  readonly phone: string;
  readonly email: string | null;
  readonly message: string | null;
  readonly extra: Readonly<Record<string, string>>;
  readonly notRequest: boolean;
}

/** 0025's ceiling on notify_attempts. */
export const SITE_LEAD_MAX_NOTIFY_ATTEMPTS = 10;

/** One request with its delivery state, as `getForDelivery` returns it. Times are ISO strings. */
export interface SiteLeadForDelivery extends SiteLeadOwnerRow {
  readonly notifiedAt: string | null;
  readonly notifyAttempts: number;
}

// --------------------------------------------------------- change requests
//
// A signed-in owner asking CustomerReady to change their site after purchase.
// Tenant keyed throughout: the owner page lists only its own rows, and the
// ops queue updates one row only through its tenant slug and id.

export type ChangeRequestStatus = "received" | "in_progress" | "done";

export interface ChangeRequestInsert {
  /** The signed-in account id. */
  readonly requestedBy: string;
  readonly summary: string;
  readonly pagePath: string;
  readonly detail: string | null;
  readonly requestedAt: Date;
}

export interface ChangeRequestRow {
  readonly id: string;
  readonly slug: string;
  readonly requestedBy: string;
  readonly summary: string;
  readonly pagePath: string;
  readonly detail: string | null;
  readonly status: ChangeRequestStatus;
  readonly requestedAt: string;
  readonly statusChangedAt: string | null;
  readonly createdAt: string;
  /** 0040: the fact edit that closed this request, or null. */
  readonly closedByEditId: string | null;
}

export interface ChangeRequestsTable {
  /** Stores one owner request for this tenant. `not_found` for an unknown slug. */
  insert(slug: string, input: ChangeRequestInsert): Promise<ChangeRequestRow>;
  /** This tenant's requests in [from, to), by requested_at. An unknown slug counts as 0. */
  countForTenant(slug: string, range: { from: Date; to: Date }): Promise<number>;
  /** This tenant's requests, newest first. An unknown slug is an empty list. */
  listForTenant(slug: string): Promise<ChangeRequestRow[]>;
  /** Ops queue: every received or in-progress request, oldest first, across tenants. */
  listForOpsOpen(): Promise<ChangeRequestRow[]>;
  /** Ops view (0040): the most recently done requests across tenants, newest first, at most `limit`. */
  listForOpsRecentDone(limit: number): Promise<ChangeRequestRow[]>;
  /**
   * Changes one row's status by tenant slug and id. False when the row is not
   * this tenant's. `closedByEditId` (0040) records the fact edit that closed
   * it: only with `done`, only once, only an edit of this tenant naming this
   * request (`constraint` otherwise).
   */
  updateStatus(slug: string, id: string, status: ChangeRequestStatus, at: Date, closedByEditId?: string | null): Promise<boolean>;
}

// ------------------------------------------------------------ fact edits (0040)
//
// Issue #99, ADR-0039: an operator's fact edit from /ops, recorded. Field
// names, stage, source and digests; never a value.

export type FactEditStage = "pre_claim" | "post_claim";
export type FactEditSource =
  | "business_website"
  | "public_registry"
  | "business_request"
  | "owner_correction"
  | "owner_change_request"
  | "owner_contact";

export interface FactEditInsert {
  readonly operatorId: string;
  readonly operatorName: string;
  readonly stage: FactEditStage;
  readonly source: FactEditSource;
  readonly fields: readonly string[];
  /** sha256 of the canonical facts before and after (`factsDigest`). */
  readonly factsBefore: string;
  readonly factsAfter: string;
  readonly correctionId: string | null;
  readonly changeRequestId: string | null;
  readonly createdAt: Date;
}

export interface FactEditRow extends Omit<FactEditInsert, "createdAt"> {
  readonly id: string;
  readonly slug: string;
  readonly createdAt: string;
}

export interface FactEditsTable {
  /** Records one edit for this tenant. `not_found` for an unknown slug; `constraint` for another tenant's report or request. */
  insert(slug: string, input: FactEditInsert): Promise<FactEditRow>;
  /** This tenant's edits, newest first. An unknown slug is an empty list. */
  listBySlug(slug: string): Promise<FactEditRow[]>;
}

// ------------------------------------------------------------ site offers (0037)
//
// Issue #67: the owner's one seasonal offer. One row per tenant; saving
// replaces it and the owner may take it down. Dates are calendar days in the
// business's own time zone, inclusive at both ends.

export interface SiteOfferInput {
  readonly offerText: string;
  /** Issue #196: the amount as the owner typed it, for the hero coupon. Absent or null: no amount line. */
  readonly price?: string | null;
  readonly terms: string | null;
  /** YYYY-MM-DD. */
  readonly startsOn: string;
  /** YYYY-MM-DD, the last day the banner shows. */
  readonly endsOn: string;
  /** The signed-in account id. */
  readonly setBy: string;
  readonly at: Date;
}

export interface SiteOfferRow {
  readonly slug: string;
  readonly offerText: string;
  /** Issue #196, migration 0064. Null until the owner types one. */
  readonly price: string | null;
  readonly terms: string | null;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly setBy: string;
  readonly updatedAt: string;
}

export interface SiteOffersTable {
  /** This tenant's offer, or null. An unknown slug is null. */
  get(slug: string): Promise<SiteOfferRow | null>;
  /** Sets this tenant's offer, replacing any earlier one. `not_found` for an unknown slug. */
  put(slug: string, input: SiteOfferInput): Promise<SiteOfferRow>;
  /**
   * Takes this tenant's offer down. False when there was none. With
   * `onlyIfUpdatedAt`, only the save with that exact `updatedAt` is removed;
   * a newer save stays and the answer is false (issue #211's ops takedown).
   */
  remove(slug: string, onlyIfUpdatedAt?: string): Promise<boolean>;
  /** The ops view: every tenant's offer, soonest end first. Offer text and dates only. */
  listForOps(): Promise<SiteOfferRow[]>;
}

// ------------------------------------------------------- owner gallery pairs (0041)
//
// Issue #66: the owner's before and after gallery. Each row pairs one approved
// before photo with one approved after photo of the same tenant, with a caption
// the owner typed, at a position the owner set. A photo sits in one pair at
// most. The owner adds, captions, orders and removes pairs from /account; the
// gallery is drawn on each page as it is served, never stored.

export interface OwnerGalleryPairInput {
  /** An owner media id of this tenant, sent for a before slot. */
  readonly beforeMediaId: string;
  /** An owner media id of this tenant, sent for an after slot. */
  readonly afterMediaId: string;
  /** The owner's own words, one line. */
  readonly caption: string;
  /** The signed-in account id. */
  readonly setBy: string;
  readonly at: Date;
}

export interface OwnerGalleryPairRow {
  readonly id: string;
  readonly slug: string;
  readonly beforeMediaId: string;
  readonly afterMediaId: string;
  readonly caption: string;
  /** Lower shows first. Not unique; ties fall back to creation order. */
  readonly position: number;
  readonly setBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface OwnerGalleryAct {
  readonly setBy: string;
  readonly at: Date;
}

export interface OwnerGalleryTable {
  /** This tenant's pairs in display order. An unknown slug is an empty list. */
  list(slug: string): Promise<OwnerGalleryPairRow[]>;
  /**
   * Appends a pair after the last one. `not_found` for an unknown slug;
   * `conflict` when either photo is already in a pair or the tenant is at the
   * pair cap. The caller checks the photos are this tenant's and approved.
   */
  add(slug: string, input: OwnerGalleryPairInput): Promise<OwnerGalleryPairRow>;
  /** Replaces one pair's caption. Null when the pair is not this tenant's. */
  setCaption(slug: string, id: string, caption: string, act: OwnerGalleryAct): Promise<OwnerGalleryPairRow | null>;
  /**
   * Sets the display order to `ids`, which must name exactly this tenant's
   * pairs. False, with nothing written, when it does not.
   */
  setOrder(slug: string, ids: readonly string[], act: OwnerGalleryAct): Promise<boolean>;
  /** Takes one pair off. The photos stay approved and kept. False when the pair is not this tenant's. */
  remove(slug: string, id: string): Promise<boolean>;
  /**
   * The operator's read (issue #66, /ops/gallery): every tenant's pairs, by
   * slug, then display order. Captions and media ids only, no customer
   * contact. Fenced (ADR-0017): only src/app/_lib/ops/owner-gallery.ts calls it.
   */
  listForOps(): Promise<OwnerGalleryPairRow[]>;
}

// ------------------------------------------------------ review request customers (0042)
//
// Issue #65: past customers an owner added in /account. Each row is sent one
// review request and at most one reminder 7 days later, through the outbound
// provider, whose send call checks the suppression list. Each send is claimed
// (its time written) before it is handed off, so two cron runs cannot both
// send it, and its outcome is written once after.

export type ReviewCustomerSource = "owner_single" | "owner_csv";
export type ReviewSendStep = "request" | "reminder";
export type ReviewSendOutcome = "sent" | "suppressed" | "failed";

export interface ReviewCustomerInput {
  /** The name the owner gave, one line. */
  readonly name: string;
  /** Normalized by the table (trimmed, lowercased). */
  readonly email: string;
  readonly source: ReviewCustomerSource;
  /** The exact words of the statement the owner checked, that each person was a real customer. */
  readonly statement: string;
  /** The signed-in account id. */
  readonly statedBy: string;
  readonly at: Date;
}

export interface ReviewCustomerRow {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly email: string;
  readonly source: ReviewCustomerSource;
  readonly statement: string;
  readonly statedBy: string;
  readonly addedAt: string;
  readonly requestAt: string | null;
  readonly requestOutcome: ReviewSendOutcome | null;
  readonly reminderAt: string | null;
  readonly reminderOutcome: ReviewSendOutcome | null;
  /** When the owner canceled the reminder, or null. A canceled reminder is never sent. */
  readonly reminderCanceledAt: string | null;
}

/** One send the cron owes: the row and which step. Name and address only, for composing. */
export interface ReviewSendDue {
  readonly id: string;
  readonly slug: string;
  readonly step: ReviewSendStep;
  readonly name: string;
  readonly email: string;
}

export interface ReviewCustomersTable {
  /** This tenant's customers, oldest added first. An unknown slug is an empty list. */
  list(slug: string): Promise<ReviewCustomerRow[]>;
  /**
   * Adds customers. An address already on this tenant's list is skipped and
   * counted, never sent twice. All or nothing against the cap: `conflict`
   * when the new rows would take the tenant past `REVIEW_CUSTOMERS_MAX`.
   * `not_found` for an unknown slug.
   */
  add(slug: string, inputs: readonly ReviewCustomerInput[]): Promise<{ added: ReviewCustomerRow[]; duplicates: number }>;
  /** Takes a customer off before their request was claimed. False when not this tenant's or already claimed. */
  remove(slug: string, id: string): Promise<boolean>;
  /** The Google Place ID on record for this tenant (`tenants.place_id`), or null. Identity only (INV-21). */
  placeIdOf(slug: string): Promise<string | null>;
  /**
   * The cron's read, across tenants: requests never claimed for rows added
   * since `addedSince`, and reminders whose request was sent between
   * `sentSince` and 7 days before `now`, never claimed. At most `limit`.
   * Name and address only.
   */
  listForOpsDue(window: { readonly now: Date; readonly addedSince: Date; readonly sentSince: Date }, limit: number): Promise<ReviewSendDue[]>;
  /**
   * Writes the step's time if it is still unclaimed (and, for a reminder,
   * the request was sent at least 7 days before `at`). True for the one
   * caller that wins; every other caller gets false and must not send.
   */
  claim(slug: string, id: string, step: ReviewSendStep, at: Date): Promise<boolean>;
  /**
   * The owner withdraws the reminder: only after the request was claimed and
   * before the reminder was. False otherwise, or when not this tenant's.
   */
  cancelReminder(slug: string, id: string, at: Date): Promise<boolean>;
  /** Writes a claimed step's outcome, once. False when unclaimed, already recorded or not this tenant's. */
  record(slug: string, id: string, step: ReviewSendStep, outcome: ReviewSendOutcome): Promise<boolean>;
}

// ------------------------------------------------------------ Command service (0043)

/** Who canceled a quarterly call: the owner in /account, or an operator in /ops. */
export type CallActor = "owner" | "ops";

/** One open call time an operator set. Not tenant-keyed: the times are The North's calendar. */
export interface CallSlotRow {
  readonly id: string;
  readonly startsAt: string;
  readonly minutes: number;
  readonly createdBy: string;
  readonly createdAt: string;
  /** The tenant holding the slot with a booking that is not canceled, or null when open. */
  readonly bookedSlug: string | null;
}

export interface CallSlotInput {
  readonly startsAt: Date;
  readonly minutes: number;
  readonly by: string;
  readonly at: Date;
}

export interface CallBookingRow {
  readonly id: string;
  readonly slug: string;
  readonly slotId: string;
  readonly startsAt: string;
  readonly minutes: number;
  /** `owner:<account id>` or `ops:<operator id>`. */
  readonly bookedBy: string;
  readonly bookedAt: string;
  readonly canceledAt: string | null;
  readonly canceledBy: CallActor | null;
}

export interface RefreshRow {
  readonly id: string;
  readonly slug: string;
  readonly seasonNote: string;
  readonly startedBy: string;
  readonly startedAt: string;
  /** What changed, one line per change, written by the operator who closed it. Null while open. */
  readonly changes: string | null;
  readonly closedAt: string | null;
  readonly emailedAt: string | null;
}

export interface LandingPageRow {
  readonly id: string;
  readonly slug: string;
  /** `/go/<slug>`, its own path on the tenant's site. */
  readonly path: string;
  readonly serviceName: string;
  readonly areaName: string;
  /** What the owner asked for, in the operator's words. */
  readonly requestNote: string;
  readonly createdBy: string;
  readonly createdAt: string;
}

export interface LandingPageInput {
  readonly path: string;
  readonly serviceName: string;
  readonly areaName: string;
  readonly requestNote: string;
  readonly by: string;
  readonly at: Date;
}

export interface CommandServiceTable {
  /** The tenant's named contact override, or null for the default. */
  contactOf(slug: string): Promise<string | null>;
  /** Sets the override; null removes it, so the default applies. `not_found` for an unknown slug. */
  setContact(slug: string, input: { readonly email: string | null; readonly by: string; readonly at: Date }): Promise<void>;
  /** Every override, across tenants, for /ops. */
  listForOpsContacts(): Promise<Array<{ readonly slug: string; readonly email: string }>>;

  /** Open call times (not withdrawn, not booked) that start at or after `from`, soonest first. Names no tenant. */
  listOpenSlots(from: Date): Promise<CallSlotRow[]>;
  /** Every call time not withdrawn that starts at or after `from`, soonest first, each with the tenant holding it. For /ops. */
  listForOpsSlots(from: Date): Promise<CallSlotRow[]>;
  addSlot(input: CallSlotInput): Promise<CallSlotRow>;
  /** Withdraws an open time. False when booked, already withdrawn or unknown. */
  withdrawSlot(id: string, at: Date): Promise<boolean>;

  /** This tenant's booking that is not canceled, or null. */
  bookingOf(slug: string): Promise<CallBookingRow | null>;
  /** Every booking, canceled or not, across tenants, whose time starts at or after `from`, soonest first. For /ops. */
  listForOpsBookings(from: Date): Promise<CallBookingRow[]>;
  /**
   * Books an open time that starts after `at`. `conflict` when the time is
   * taken or withdrawn, or the tenant already holds a booking.
   */
  book(slug: string, slotId: string, by: string, at: Date): Promise<CallBookingRow>;
  /** Cancels this tenant's booking, once. False when not this tenant's or already canceled. */
  cancelBooking(slug: string, id: string, by: CallActor, at: Date): Promise<boolean>;
  /**
   * Moves this tenant's booking to another open time in one step: the old
   * row is canceled by `by` and a new row books the new time. `conflict`
   * when the new time is taken, withdrawn or past; `not_found` when the
   * booking is not this tenant's or is already canceled.
   */
  reschedule(slug: string, id: string, slotId: string, by: CallActor, bookedBy: string, at: Date): Promise<CallBookingRow>;

  /** This tenant's refreshes, newest first. */
  listRefreshes(slug: string): Promise<RefreshRow[]>;
  /** Every tenant's refreshes, newest first. For /ops. */
  listForOpsRefreshes(): Promise<RefreshRow[]>;
  /** Opens a refresh. `conflict` when this tenant already has one open. */
  startRefresh(slug: string, input: { readonly seasonNote: string; readonly by: string; readonly at: Date }): Promise<RefreshRow>;
  /** Closes an open refresh with what changed, once. */
  closeRefresh(slug: string, id: string, input: { readonly changes: string; readonly at: Date }): Promise<boolean>;
  /** Records the owner's what-changed email, once, on a closed refresh. */
  markRefreshEmailed(slug: string, id: string, at: Date): Promise<boolean>;

  /** This tenant's landing pages not retired, oldest first. */
  listLandingPages(slug: string): Promise<LandingPageRow[]>;
  /** Every tenant's landing pages not retired, oldest first. For /ops. */
  listForOpsLandingPages(): Promise<LandingPageRow[]>;
  /** `conflict` when the path is taken on this tenant or the tenant is at `LANDING_PAGES_MAX`. */
  addLandingPage(slug: string, input: LandingPageInput): Promise<LandingPageRow>;
  /** Takes a landing page down: the row stays with its `removed_at`, and the path stops serving. */
  retireLandingPage(slug: string, id: string, at: Date): Promise<boolean>;
}

// ------------------------------------------------------------ take-down requests (0039)

/** Who is asking, as the requester says. Kept to a closed list so no free text lands in a column ops sorts by. */
export type TakedownRelationship = "owner" | "staff" | "other";

/**
 * How ops closed a request: the site came down, ops decided not to act and
 * recorded why elsewhere, the named photo was removed for good, or the named
 * line was fixed in the facts (issue #257, 0067).
 */
export type TakedownResolution = "taken_offline" | "declined" | "photo_removed" | "text_fixed";

/**
 * Issue #257, 0067: what a request asks to come down. Every row before 0067
 * reads as `site`. Only `site` requests hold a publish or a billing resume.
 */
export type TakedownScope = "site" | "photo" | "text";

/** A business asking us to take its outreach site down (issue #98, item 5). */
export interface TakedownRequestInput {
  readonly requesterName: string;
  readonly requesterEmail: string;
  readonly relationship: TakedownRelationship;
  /** Optional, up to 1000 characters. */
  readonly message: string | null;
  readonly at: Date;
  /** Issue #257. Omitted, `site`. */
  readonly scope?: TakedownScope;
  /** The page or photo address, or a description, 1 to 500 characters, one line. Required for `photo` and `text`. */
  readonly target?: string | null;
  /** The tenant media id a `photo` request resolved to. Only for `photo`. */
  readonly mediaId?: string | null;
}

export interface TakedownRequestRow {
  readonly id: string;
  readonly slug: string;
  readonly requesterName: string;
  readonly requesterEmail: string;
  readonly relationship: TakedownRelationship;
  readonly message: string | null;
  readonly receivedAt: string;
  readonly resolvedAt: string | null;
  readonly resolvedBy: string | null;
  readonly resolution: TakedownResolution | null;
  /** Issue #257, 0067. `site` for every row before it. */
  readonly scope: TakedownScope;
  readonly target: string | null;
  readonly mediaId: string | null;
}

export interface TakedownResolveInput {
  readonly resolution: TakedownResolution;
  /** `operator:<id>`. */
  readonly resolvedBy: string;
  readonly at: Date;
}

export interface TakedownRequestsTable {
  /** Appends a request for this tenant. `not_found` for an unknown slug. */
  insert(slug: string, input: TakedownRequestInput): Promise<TakedownRequestRow>;
  /** Closes every open request for this tenant. Returns rows closed; an unknown slug closes none. */
  resolveOpenForTenant(slug: string, input: TakedownResolveInput): Promise<number>;
  /**
   * Issue #251: how many of this tenant's WHOLE-SITE requests are still open,
   * and nothing else (no requester detail). Per tenant, so it sits outside the
   * ops fence: the billing webhook holds a resume while one is open. Issue
   * #257: a `photo` or `text` request is not counted, so it never holds a
   * publish or a resume. An unknown slug is 0.
   */
  openCountForTenant(slug: string): Promise<number>;
  /** The ops queue: every request, open first, oldest first within each. Requester contact included; ops only. */
  listForOps(): Promise<TakedownRequestRow[]>;
  /**
   * Issue #257: closes one open request of this tenant by id (Decline,
   * Restore, Remove for good, Mark fixed). False when there is no such open
   * request, so a repeat closes nothing.
   */
  resolveOne(slug: string, id: string, input: TakedownResolveInput): Promise<boolean>;
}

// ------------------------------------------------------------ site photo holds (0067)

/** How a hold ended: the photo came off for good, or it was put back. */
export type SitePhotoHoldOutcome = "removed" | "restored";

/** Issue #257: one tenant photo served as a plain placeholder while a request about it is reviewed. */
export interface SitePhotoHoldRow {
  readonly id: string;
  readonly slug: string;
  readonly mediaId: string;
  /** The take-down request that put it on hold, or null for a manual hold by ops. */
  readonly requestId: string | null;
  readonly heldAt: string;
  /** `takedown:<request id>` or `operator:<id>`. */
  readonly heldBy: string;
  readonly releasedAt: string | null;
  readonly releasedBy: string | null;
  readonly outcome: SitePhotoHoldOutcome | null;
}

export interface SitePhotoHoldInput {
  readonly mediaId: string;
  readonly requestId: string | null;
  readonly heldBy: string;
  readonly at: Date;
}

export interface SitePhotoHoldRelease {
  readonly outcome: SitePhotoHoldOutcome;
  readonly releasedBy: string;
  readonly at: Date;
}

export interface SitePhotoHoldsTable {
  /** Opens a hold. `conflict` when this tenant already has an open hold on the id; `not_found` for an unknown slug. */
  hold(slug: string, input: SitePhotoHoldInput): Promise<SitePhotoHoldRow>;
  /** Releases the open hold on this id. Null when none is open, so a repeat releases nothing. */
  release(slug: string, mediaId: string, input: SitePhotoHoldRelease): Promise<SitePhotoHoldRow | null>;
  /** This tenant's open holds, oldest first. Read on every serve; an unknown slug has none. */
  openForTenant(slug: string): Promise<SitePhotoHoldRow[]>;
  /** How many holds a take-down request opened on this tenant at or after `since` (the automatic hold cap). */
  automaticSince(slug: string, since: Date): Promise<number>;
  /** Every hold, open first, oldest first. Ops only. */
  listForOps(): Promise<SitePhotoHoldRow[]>;
}

// ------------------------------------------------------------------- the db

export interface Db {
  /** Which implementation this is, for diagnostics and the ops overview. */
  readonly kind: "postgres" | "fake";
  readonly organizations: OrganizationsTable;
  readonly tenants: TenantsTable;
  readonly sites: SitesTable;
  readonly subscriptions: SubscriptionsTable;
  readonly accounts: AccountsTable;
  /** The `account_sessions` table. */
  readonly sessions: SessionsTable;
  /** The `interest_submissions` table (0007). */
  readonly interest: InterestTable;
  /** The `trade_intake_requests` table (0028), the /start form. */
  readonly tradeIntake: TradeIntakeTable;
  /** The `outbound_suppressions` table. */
  readonly suppressions: SuppressionsTable;
  /** The `ops_signin_failures` table (0009). Gate state, not tenant data; INV-28 clause 5. */
  readonly opsSigninFailures: OpsSigninFailuresTable;
  /** The `stock_photos` library (0011). Not tenant data; service role only. */
  readonly stockPhotos: StockPhotosTable;
  /** Tenant `media` rows with license `pexels` (0011), plus the one fenced cross-tenant read. */
  readonly stockMedia: StockMediaTable & StockMediaOpsReads;
  /** Owner photo links (0002 reworked by 0012). Service role only. */
  readonly photoRequests: PhotoRequestsTable;
  /** `consent_grants` rows of class `site_photos`, method `photo_link` (0012), and no other. */
  readonly sitePhotoGrants: SitePhotoGrantsTable;
  /**
   * Tenant `media` rows with license `owner_upload` (0012), the slice B
   * review moves, and the one fenced cross-tenant read.
   */
  readonly ownerMedia: OwnerMediaTable & OwnerMediaReviewTable & OwnerMediaOpsReads;
  /** `action_log` rows of class `site_photos` (0001, 0012's enum value), and no other, plus the one fenced cross-tenant read. */
  readonly sitePhotoActions: SitePhotoActionsTable & SitePhotoActionsOpsReads;
  /** The `magic_link_uses` table (0015). Not tenant data; service role insert and select only. */
  readonly magicLinkUses: MagicLinkUsesTable;
  /** INV-10's purge of unclaimed previews (0019), one RPC. Dry run unless `execute` is exactly true. */
  readonly previewPurge: PreviewPurgeTable;
  /** #96's allowlisted fixture purge (0038), one RPC. Dry run unless `execute` is exactly true. */
  readonly fixturePurge: FixturePurgeTable;
  /** `fact_attestations` rows that carry a fact version (0021): the owner's confirmations. Append-only. */
  readonly factAttestations: FactAttestationsTable;
  /** `fact_corrections` (0021): the owner's reports that a fact is wrong. Resolved once, never deleted. */
  readonly factCorrections: FactCorrectionsTable;
  /** Issue #227: `fact_attestations` rows the owner typed (provenance `typed`, no version). Append-only. */
  readonly ownerEnteredFacts: OwnerEnteredFactsTable;
  /** `site_leads` (0025): quote requests from a tenant's live form. Tenant-keyed; the cross-tenant reads are counts only (LF7). */
  readonly siteLeads: SiteLeadsTable;
  /** `change_requests` (0026): after-purchase owner site changes. Tenant-keyed. */
  readonly changeRequests: ChangeRequestsTable;
  /** `fact_edits` (0040, issue #99): operator fact edits, recorded. Tenant-keyed, append-only. */
  readonly factEdits: FactEditsTable;
  /** `tenant_domains` and `tenant_domain_events` (0027): the owner's own domain. Tenant-keyed; listForOps is fenced. */
  readonly tenantDomains: TenantDomainsTable;
  /** `publish_reviews` and `publish_events` (0032): owner review and the publish ledger. Tenant-keyed. */
  readonly publishing: PublishingTable;
  /** `terms_acceptances` (0036, issue #55): the buyer's Terms acceptance at checkout. Tenant-keyed, append-only. */
  readonly termsAcceptances: TermsAcceptancesTable;
  /** `site_offers` (0037, issue #67): the owner's one seasonal offer banner. Tenant-keyed; listForOps is the ops view. */
  readonly siteOffers: SiteOffersTable;
  /** `takedown_requests` (0039, issue #98): removal requests for outreach sites. Tenant-keyed; listForOps is the ops queue. */
  readonly takedownRequests: TakedownRequestsTable;
  /** Issue #257, 0067. */
  readonly sitePhotoHolds: SitePhotoHoldsTable;
  /** `owner_gallery_pairs` (0041, issue #66): the owner's before and after pairs. Tenant-keyed. */
  readonly ownerGallery: OwnerGalleryTable;
  /** `review_request_customers` (0042, issue #65): past customers for review requests. Tenant-keyed; listForOpsDue is the cron's read. */
  readonly reviewCustomers: ReviewCustomersTable;
  /** 0043 (issue #70): Command's named contact, quarterly call times and bookings, quarterly refreshes and ad landing pages. */
  readonly commandService: CommandServiceTable;
}

// ------------------------------------------------------------ terms acceptances (0036)

/**
 * Issue #55: one checkout's Terms acceptance, as Stripe reported it on the
 * completed session. `termsVersion` is the effective date of
 * `docs/legal/terms.md` the buyer was shown (YYYY-MM-DD). No name, email or
 * card rides on it.
 */
export interface TermsAcceptanceInput {
  /** The checkout session (`cs_...`). One row per session. */
  readonly sessionId: string;
  readonly termsOfService: "accepted";
  /** When the checkout completed: Stripe's event time. Stripe records no separate consent time. */
  readonly acceptedAt: Date;
  readonly termsVersion: string;
  /** The session's own mode: true live, false test. */
  readonly live: boolean;
}

export interface TermsAcceptanceRow {
  readonly slug: string;
  readonly sessionId: string;
  readonly termsOfService: "accepted";
  readonly acceptedAt: string;
  readonly termsVersion: string;
  readonly live: boolean;
}

export interface TermsAcceptancesTable {
  /** Appends the session's acceptance. A second write for the same session is a no-op, so a retried webhook adds nothing. */
  record(slug: string, input: TermsAcceptanceInput): Promise<void>;
  /** The newest acceptance for this tenant, or null. */
  latest(slug: string): Promise<TermsAcceptanceRow | null>;
}

// ------------------------------------------------------------ tenant domains (0027)

export type TenantDomainStatus = "pending" | "verifying" | "misconfigured" | "verified";

export type TenantDomainSsl = "pending" | "issued" | "failed";

export interface TenantDomainRecord {
  readonly type: "A" | "CNAME" | "TXT";
  readonly name: string;
  readonly value: string;
}

export interface TenantDomainRow {
  readonly slug: string;
  readonly domain: string;
  readonly status: TenantDomainStatus;
  readonly records: readonly TenantDomainRecord[];
  readonly lastCheckedAt: string | null;
  readonly verifiedAt: string | null;
  readonly createdAt: string;
  /** Vercel's certificate state at the last attach or check (0033). Null before the first one wrote it. */
  readonly ssl: TenantDomainSsl | null;
}

export type TenantDomainAction = "attach" | "check" | "remove" | "operator_remove";

export interface TenantDomainEvent {
  readonly domain: string;
  readonly action: TenantDomainAction;
  readonly actor: string;
  readonly result: string;
  readonly at: Date;
}

export interface TenantDomainsTable {
  getForTenant(slug: string): Promise<TenantDomainRow | null>;
  /** Inserts the tenant's one domain. A domain held by any tenant, or a tenant that already has one, is DbError "conflict". */
  insert(slug: string, domain: string, at: Date): Promise<TenantDomainRow>;
  /** Writes what the provider last reported. False when the tenant has no such domain. */
  updateState(
    slug: string,
    domain: string,
    patch: { status: TenantDomainStatus; records: readonly TenantDomainRecord[]; at: Date; ssl?: TenantDomainSsl },
  ): Promise<boolean>;
  /** Deletes the tenant's domain row. False when there was none. */
  remove(slug: string, domain: string): Promise<boolean>;
  /** Appends to tenant_domain_events. */
  logEvent(slug: string, event: TenantDomainEvent): Promise<void>;
  /** Events of one action for this tenant at or after `since`, for the per-tenant rate limit. */
  countEventsSince(slug: string, action: TenantDomainAction, since: Date): Promise<number>;
  /** Cross-tenant read for /ops only (fence). */
  listForOps(): Promise<TenantDomainRow[]>;
}

// ------------------------------------------------------------ publishing (0032)

/** `publish_events.action`: a site went live, a publish was refused, or a site left live. */
export type PublishEventAction = "publish" | "refused" | "unpublish";

/** The owner's confirmation of the exact pages that will publish (ADR-0034). */
export interface PublishReviewInput {
  readonly accountId: string;
  readonly ownerEmail: string;
  /** The served version the owner looked at (`ServedSite.ref`). */
  readonly siteRef: string;
  /** sha256 hex over the published bytes of every page, in path order. */
  readonly pagesSha256: string;
  readonly paths: readonly string[];
  readonly confirmedAt: Date;
}

export interface PublishReviewRow {
  readonly slug: string;
  readonly accountId: string;
  readonly ownerEmail: string;
  readonly siteRef: string;
  readonly pagesSha256: string;
  readonly paths: readonly string[];
  readonly confirmedAt: string;
}

export interface PublishEventInput {
  readonly action: PublishEventAction;
  /** A fixed code (`live`, `qa_blocked`, `launch_hold`, `canceled`, ...), never free text. */
  readonly result: string;
  /** `owner:<account id>`, `billing`, `ops:<operator>`. */
  readonly actor: string;
  /** Required on `publish`: the version that went live. */
  readonly siteRef: string | null;
  /** QA blocker rule ids on a `qa_blocked` refusal; otherwise empty. */
  readonly rules: readonly string[];
  readonly at: Date;
}

export interface PublishEventRow {
  readonly slug: string;
  readonly action: PublishEventAction;
  readonly result: string;
  readonly actor: string;
  readonly siteRef: string | null;
  readonly rules: readonly string[];
  readonly at: string;
}

export interface PublishingTable {
  /** Appends a confirmation. Tenant-keyed. */
  recordReview(slug: string, input: PublishReviewInput): Promise<PublishReviewRow>;
  /** The newest confirmation for this tenant, or null. */
  latestReview(slug: string): Promise<PublishReviewRow | null>;
  /** Appends an event. Tenant-keyed. */
  logEvent(slug: string, event: PublishEventInput): Promise<void>;
  /** The newest event for this tenant, of one action when given, or null. */
  latestEvent(slug: string, action?: PublishEventAction): Promise<PublishEventRow | null>;
}
