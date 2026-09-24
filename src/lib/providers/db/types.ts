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
 *
 * Deletes. There are exactly two deletes in this interface, both sweeps of
 * expired rows that take no key from a caller: `sessions.deleteExpired` and
 * `opsSigninFailures.deleteExpired`. Nothing else here can remove a row.
 * Tenants purge under INV-10 through the database's own cron with ADR-0014
 * condition 2's predicate, never through application code; suppressions and
 * receipts are append only by law and by schema; a sign-out expires its
 * session rather than deleting it, so the two sweeps stay the only deletes.
 * `fake.test.ts` pins the list by name.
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

/**
 * A served site is immutable (ADR-0012 decision 2, INV-20): a tenant has at
 * most one `ready` row, and the first generation to complete keeps it. A
 * later completion for the same tenant, such as a second instance losing a
 * single-flight race (ADR-0017), is marked `superseded` and the call returns
 * the existing ready site with `inserted: false`. Nothing here replaces a
 * served site; regeneration is an operator act this interface does not offer.
 *
 * Two write shapes, same rules:
 *   - one shot: `insertGeneration` and `recordFailure`, matching the file
 *     store's `writeStoredSite` and `writeFailure`;
 *   - staged: `beginGeneration` writes a `generating` row the ops console can
 *     see while the model runs, then `completeGeneration` or `failGeneration`
 *     settles that row.
 */
export interface SitesTable {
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
}

/** `ReceiptLine` from the billing store, as stored in the `receipts` jsonb array. */
export interface ReceiptRow {
  readonly key: string;
  readonly type: "checkout.completed";
  readonly at: string;
  readonly tier: TierId;
  readonly priceUsd: number;
  readonly test: true;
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
   * Idempotent by key. `appended: false` means the key was already present
   * when this call looked. Throws `not_found` when no subscription row exists
   * for the slug (upsert first).
   */
  appendProcessedEventKey(slug: string, key: string): Promise<{ appended: boolean }>;
  /** Idempotent by `receipt.key`, same contract as `appendProcessedEventKey`. */
  appendReceipt(slug: string, receipt: ReceiptRow): Promise<{ appended: boolean }>;
  /** OPS ONLY. Every subscription row, ordered by slug. */
  listForOps(): Promise<SubscriptionRow[]>;
}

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
  readonly submittedAt: string;
}

export interface InterestInsert {
  /** Defaults to a fresh uuid. Idempotent by id when supplied. */
  readonly id?: string;
  readonly businessName: string;
  readonly email: string;
  readonly city?: string | null;
  readonly submittedAt: string;
}

export interface InterestTable {
  insert(input: InterestInsert): Promise<InterestRow>;
  /** OPS ONLY. Newest `submittedAt` first, id descending as the tiebreak. */
  listForOps(): Promise<InterestRow[]>;
}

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
  /** Row count. The ops console's figure and half of the backfill check. */
  count(): Promise<number>;
  /**
   * The other half of the backfill check: which of these event ids (the file
   * store's) are absent from the table, sorted. Empty plus an equal `count()`
   * proves the id sets match, without the table ever listing itself.
   */
  missingIds(ids: readonly string[]): Promise<string[]>;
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
  /** The `outbound_suppressions` table. */
  readonly suppressions: SuppressionsTable;
  /** The `ops_signin_failures` table (0009). Gate state, not tenant data; INV-28 clause 5. */
  readonly opsSigninFailures: OpsSigninFailuresTable;
}
