import { purgeTenantCache } from "@/app/_lib/tenant-cache";
import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { checkoutAllowed, type FactsGate } from "@/app/_lib/accounts/fact-confirm-gate";
import { loadFactsGate } from "@/app/_lib/accounts/fact-confirm";
import { PAUSE_UNKNOWN, pauseOf, type PauseRead } from "@/app/_lib/accounts/tenant-state";
import { tenantHasPhone } from "@/app/_lib/accounts/phone-gate";
import type { ServedGateAuditSource } from "@/app/_lib/ops/served-gate-audit";
import { PUBLISH_LIVE, PUBLISH_TEST_MODE_ALLOWED } from "@/app/control/_components/launch-flags";
import { isSampleSlug } from "@/lib/pipeline/fixture-samples";
import type { PublishEventInput, TenantStatus } from "@/lib/providers/db/types";
import { defaultPublishSource, gatePublishable, readPublishable } from "./pages";
import { publishStore, type PublishStore } from "./store";
import { alertProductionError } from "@/app/_lib/ops/error-alert";
import { indexingStore, IndexingUnavailableError } from "@/app/_lib/indexing/store";
import { DbError } from "@/lib/providers/db/errors";
import type { IndexRevokeOutcome } from "@/app/_lib/indexing/approve";
import type { IndexingTable } from "@/lib/providers/db/indexing";
import { takedownStore } from "@/app/_lib/takedown/store";
import { textingOnPublish } from "@/app/_lib/sms/on-publish";

/**
 * Publishing a customer site, and taking it down again (ADR-0034).
 *
 * `publishSite` is the one server-side transition preview -> publishing ->
 * live. It runs every check before its first write, because 0019's guard
 * refuses any return to `preview`: a refusal leaves the tenant exactly as it
 * was. In order, cheapest first:
 *
 *   1. a sample never publishes (SG1);
 *   2. the launch hold, `PUBLISH_LIVE` (issue #1): false refuses every tenant;
 *   3. the tenant is not already live and not closed; and, for anyone but
 *      an operator, not held by ops (issue #251, `ownerPublishHold`: an
 *      operator hold or a take-down as the newest offline reason, or an open
 *      take-down request);
 *   4. an active plan: `state === "active"` and `live === true`, or a
 *      test-mode plan only while `PUBLISH_TEST_MODE_ALLOWED` (false); and
 *      not paused at the provider (`pauseOf`; a read that fails refuses);
 *   5. the owner's facts are confirmed (`FACT_CONFIRM_STEP_ENABLED`, the
 *      same gate checkout uses);
 *   6. the publishable pages exist (`readPublishable`);
 *   7. the owner's latest review names this exact version and these exact
 *      bytes;
 *   8. the QA gate passes on the publish surface, INV-11 state rules
 *      included. Any blocker refuses, and its rule ids go to the ledger for
 *      ops.
 *
 * Then `publishing`, then `live` with `published_at`, then a `publish` row
 * naming the version. Last, `textingOnPublish` (issue #12) creates a Growth or
 * Command client's texting account once, off while texting is off, and logs
 * what the text-back sender still lacks; it refuses nothing. Every refusal after the sample check writes one
 * `refused` row with its code, best effort: a ledger that cannot be written
 * never turns a refusal into a publish, or a publish into an error.
 *
 * Issue #41, ADR-0055: a site going from not live to live first clears any
 * index approval still on it (`clearIndexApprovalOnPublish`, reason
 * `republish`). An unpublish revokes the approval too, but that revoke is a
 * separate write, so a revoke that failed, or an unpublish the webhook never
 * managed, would otherwise leave Brendan's old approval on a site that
 * comes back. The clear runs BEFORE the status writes: if an approval is
 * there and cannot be cleared, the publish refuses (`unavailable`), so a
 * stale approval can never ride a resume. Nothing restores an approval.
 *
 * One live site may publish again: one whose served version no publish row
 * names (a regenerate or a refused swap since the last publish), which the
 * public host answers with the retry page. Every check above runs, the status
 * and the index approval stay, and only the publish row is written.
 *
 * `unpublishTenant` moves a live (or half published) tenant off `live`:
 * pause to `paused`, cancel and offboarding to `offboarding`. The edge rule
 * reads `status = 'live'`, so the public host returns to the share-token
 * gate on the next request (nothing caches a yes). The SQL rule also wants
 * an active subscription, so a cancel stops serving even if this write
 * fails; a pause keeps the subscription active, so the pause path reports a
 * failed write.
 *
 * Issue #41, ADR-0055: every unpublish also revokes Brendan's index approval,
 * with the operator's cause as the reason or `billing_unpublish` for a
 * pause, cancel or offboarding (Brendan, Nov 11 2026: "yes, revoke indexing
 * approval on billing pause or cancel"). A site that comes back stays
 * noindex until he approves it again through the ops control; nothing
 * restores an approval on its own.
 *
 * In postgres mode with 0059 applied, the status write, the ledger row and
 * the revoke are ONE transaction (`indexing.unpublishAndRevoke`, the SQL
 * function `unpublish_tenant_revoke_index`), so the status and the approval
 * can never disagree. Before 0059 is applied, and in files mode, the writes
 * are separate: the revoke follows the status write and never decides the
 * outcome, and a revoke that fails is reported two ways, a production error
 * alert to ops and `onIndexRevoke("failed")` for the caller's audit row.
 * The backstop either way is `clearIndexApprovalOnPublish`: the site cannot
 * go live again while that approval is still on it.
 */

export type PublishRefusal =
  | "launch_hold"
  | "already_live"
  | "plan_not_active"
  | "test_mode"
  | "plan_paused"
  | "facts_unconfirmed"
  | "no_phone"
  | "no_site"
  | "facts_changed"
  | "review_needed"
  | "review_stale"
  | "qa_blocked"
  | "offline_hold"
  | "takedown"
  | "takedown_requested"
  | "unavailable";

export type PublishOutcome =
  | { readonly ok: true; readonly publishedAt: string; readonly ref: string }
  | { readonly ok: false; readonly reason: PublishRefusal; readonly rules: readonly string[] };

export interface PublishDeps {
  /** Omitted, `PUBLISH_LIVE`. */
  readonly live?: boolean;
  /** Omitted, `PUBLISH_TEST_MODE_ALLOWED`. */
  readonly allowTestMode?: boolean;
  readonly store?: PublishStore;
  readonly source?: ServedGateAuditSource;
  readonly subscription?: (slug: string) => Promise<SubscriptionRecord>;
  readonly factsGate?: (slug: string) => Promise<FactsGate>;
  /** Omitted, `pauseOf`: the provider's own read. */
  readonly pause?: (slug: string) => Promise<PauseRead>;
  /** Omitted, `tenantHasPhone` over the confirmed facts (issue #54). */
  readonly hasPhone?: (slug: string) => Promise<boolean>;
  /** Omitted, `indexingStore()`. */
  readonly indexing?: IndexingTable;
  /** Issue #251: open take-down requests for the slug. Omitted, `takedownStore().openCountForTenant`. */
  readonly openTakedowns?: (slug: string) => Promise<number>;
  /** Issue #12: omitted, `textingOnPublish`. Runs after the site is live and never changes the outcome. */
  readonly texting?: (slug: string, subscription: SubscriptionRecord) => Promise<unknown>;
  readonly now?: () => Date;
}

/**
 * Issue #251 (Product review 5931586252): why a site ops took down may not go
 * back up through anyone but an operator.
 *   offline_hold        the site is down and its newest unpublish row is an
 *                       operator hold (`operator_hold`);
 *   takedown            the same, for a take-down the business asked for
 *                       (`owner_takedown_request`);
 *   takedown_requested  a take-down request for the slug is still open.
 */
export type OwnerHoldReason = "offline_hold" | "takedown" | "takedown_requested";

/**
 * Whether a non-operator publish (the owner's Confirm and publish, the
 * billing resume) must refuse. Null when nothing holds the site. Throws when
 * a read fails, and every caller then refuses: an unread hold is a hold.
 * A live site is never held here (the publish step answers `already_live`).
 */
export async function ownerPublishHold(
  slug: string,
  deps: { readonly store?: PublishStore; readonly openTakedowns?: (slug: string) => Promise<number> } = {},
): Promise<OwnerHoldReason | null> {
  const store = deps.store ?? publishStore();
  const state = await store.state(slug);
  if (state.status !== "live" && state.status !== "publishing") {
    const last = await store.latestEvent(slug, "unpublish");
    if (last?.result === "operator_hold") return "offline_hold";
    if (last?.result === "owner_takedown_request") return "takedown";
  }
  const open = await (deps.openTakedowns ?? ((s: string) => takedownStore().openCountForTenant(s)))(slug);
  return open > 0 ? "takedown_requested" : null;
}

/** Operators (`operator:<id>`, the ops console) may publish over a hold; nobody else may. */
export const isOperatorActor = (actor: string): boolean => actor.startsWith("operator:");

/** Statuses a publish may start from. `live` is already there; `closed` is final. */
export const PUBLISHABLE_FROM: ReadonlySet<TenantStatus> = new Set(["preview", "publishing", "paused", "offboarding"]);

/** Whether a live tenant's served version is one no publish row names, so the public host is not serving it. */
export async function servedIsUnpublished(slug: string, store: PublishStore, source: ServedGateAuditSource): Promise<boolean> {
  const served = await source.served(slug);
  return served !== null && (await store.latestEvent(slug, "publish"))?.siteRef !== served.ref;
}

/** Why this plan cannot publish, or null when it can. */
export function planRefusal(sub: Pick<SubscriptionRecord, "state" | "live">, allowTestMode: boolean = PUBLISH_TEST_MODE_ALLOWED): "plan_not_active" | "test_mode" | null {
  if (sub.state !== "active") return "plan_not_active";
  if (sub.live === true) return null;
  if (sub.live === false) return allowTestMode ? null : "test_mode";
  return "plan_not_active";
}

async function logQuietly(store: PublishStore, slug: string, event: PublishEventInput): Promise<void> {
  try {
    await store.logEvent(slug, event);
  } catch {
    // ADR-0024's posture: the ledger never decides the outcome.
  }
}

export async function publishSite(slug: string, actor: string, deps: PublishDeps = {}): Promise<PublishOutcome> {
  const now = (deps.now ?? (() => new Date()))();
  if (isSampleSlug(slug)) return { ok: false, reason: "unavailable", rules: [] };
  const store = deps.store ?? publishStore();
  const refuse = async (reason: PublishRefusal, rules: readonly string[] = []): Promise<PublishOutcome> => {
    await logQuietly(store, slug, { action: "refused", result: reason, actor, siteRef: null, rules, at: now });
    return { ok: false, reason, rules };
  };

  if (!(deps.live ?? PUBLISH_LIVE)) return refuse("launch_hold");

  try {
    const state = await store.state(slug);
    const source = deps.source ?? defaultPublishSource();
    const again = state.status === "live";
    if (again && !(await servedIsUnpublished(slug, store, source))) return refuse("already_live");
    if (!again && !PUBLISHABLE_FROM.has(state.status)) return refuse("unavailable");
    // Issue #251: a hold or take-down stands until an operator publishes.
    if (!isOperatorActor(actor)) {
      const hold = await ownerPublishHold(slug, { store, ...(deps.openTakedowns ? { openTakedowns: deps.openTakedowns } : {}) });
      if (hold !== null) return refuse(hold);
    }

    const sub = await (deps.subscription ?? ((s: string) => loadSubscription(s)))(slug);
    const plan = planRefusal(sub, deps.allowTestMode ?? PUBLISH_TEST_MODE_ALLOWED);
    if (plan) return refuse(plan);
    // A pause is the provider's (ADR-0025): the record still reads active.
    // Paused refuses; a read that fails cannot tell, so it refuses too.
    const pause = await (deps.pause ?? ((s: string) => pauseOf(s)))(slug);
    if (pause === PAUSE_UNKNOWN) return refuse("unavailable");
    if (pause !== null) return refuse("plan_paused");

    const gate = await (deps.factsGate ?? ((s: string) => loadFactsGate(s)))(slug);
    if (!checkoutAllowed(gate)) return refuse("facts_unconfirmed");
    // Issue #54: a call-only site with no phone a customer could call never goes public.
    if (!(await (deps.hasPhone ?? ((s: string) => tenantHasPhone(s)))(slug))) return refuse("no_phone");

    const read = await readPublishable(slug, source);
    if (!read.ok) return refuse(read.reason === "facts_changed" ? "facts_changed" : "no_site");
    const site = read.site;

    const review = await store.latestReview(slug);
    if (!review) return refuse("review_needed");
    if (review.siteRef !== site.ref || review.pagesSha256 !== site.sha256) return refuse("review_stale");

    const qa = await gatePublishable(slug, site, source);
    if (!qa.passed) return refuse("qa_blocked", qa.rules);

    const event: PublishEventInput = { action: "publish", result: "live", actor, siteRef: site.ref, rules: [], at: now };
    const publishedAt = (again ? state.publishedAt : null) ?? now.toISOString();
    if (again) {
      // The row is the whole publish here, so a write that fails is a refusal.
      await store.logEvent(slug, event);
    } else {
      // Issue #41: no stale approval rides a resume (see the module comment).
      if ((await clearIndexApprovalOnPublish(deps.indexing ?? indexingStore(), slug, actor, now)) === "failed") return refuse("unavailable");

      // Every check passed. The two writes, then the ledger row.
      await store.setState(slug, { status: "publishing" });
      await store.setState(slug, { status: "live", publishedAt });
      await logQuietly(store, slug, event);
    }
    await purgeTenantCache(slug);
    // Issue #12: the client's texting account. The site is already live.
    await (deps.texting ?? textingOnPublish)(slug, sub).catch(() => undefined);
    return { ok: true, publishedAt, ref: site.ref };
  } catch (err) {
    // Issue #57: a publish that threw (never a refusal) reaches ops, at most once an hour.
    await alertProductionError({ failure: "publish", route: "/publish", slug, error: err });
    return refuse("unavailable");
  }
}

/**
 * Why a site left live. The first three come from billing (pause, cancel,
 * offboarding). The last two are the operator's Take offline (issue #98),
 * which never touches billing: `operator_hold` is our own decision, and
 * `owner_takedown_request` honors a removal request from the business. Both
 * move the tenant to `paused`, which the publish step accepts again later.
 * Each cause is the `publish_events.result` code, which 0032's CHECK holds to
 * a pattern, not a list, so a new cause needs no migration.
 */
export type UnpublishCause = "paused" | "canceled" | "offboarding" | "operator_hold" | "owner_takedown_request";

export const OPERATOR_UNPUBLISH_CAUSES = ["operator_hold", "owner_takedown_request"] as const satisfies readonly UnpublishCause[];
export type OperatorUnpublishCause = (typeof OPERATOR_UNPUBLISH_CAUSES)[number];

/**
 * `recorded` (issue #251): an operator's Take offline on a site a billing
 * pause already took down. Nothing was live to move, but the cause is written
 * as the newest unpublish row, so a resume cannot put the site back over it.
 */
export type UnpublishOutcome = "unpublished" | "recorded" | "not_live" | "failed";

interface UnpublishDeps {
  readonly store?: PublishStore;
  readonly indexing?: IndexingTable;
  /** Told how the index revoke went, for the caller's audit row. */
  readonly onIndexRevoke?: (outcome: IndexRevokeOutcome) => void;
  readonly now?: () => Date;
}

const isOperatorCause = (cause: UnpublishCause): cause is OperatorUnpublishCause => (OPERATOR_UNPUBLISH_CAUSES as readonly string[]).includes(cause);

/** The `index_approval_events.reason` an unpublish writes: billing causes share one code. */
export const INDEX_REVOKE_REASON_FOR: Readonly<Record<UnpublishCause, "billing_unpublish" | "operator_hold" | "owner_takedown_request">> = {
  paused: "billing_unpublish",
  canceled: "billing_unpublish",
  offboarding: "billing_unpublish",
  operator_hold: "operator_hold",
  owner_takedown_request: "owner_takedown_request",
};

const STATUS_FOR: Readonly<Record<UnpublishCause, "paused" | "offboarding">> = {
  paused: "paused",
  canceled: "offboarding",
  offboarding: "offboarding",
  operator_hold: "paused",
  owner_takedown_request: "paused",
};

export async function unpublishTenant(
  slug: string,
  cause: UnpublishCause,
  actor: string,
  deps: UnpublishDeps = {},
): Promise<UnpublishOutcome> {
  const outcome = await unpublishTenantWrite(slug, cause, actor, deps);
  // Issue #283: whatever happened, no cached copy of this tenant outlives it.
  if (outcome !== "failed") await purgeTenantCache(slug);
  return outcome;
}

async function unpublishTenantWrite(
  slug: string,
  cause: UnpublishCause,
  actor: string,
  deps: UnpublishDeps = {},
): Promise<UnpublishOutcome> {
  if (isSampleSlug(slug)) return "not_live";
  const store = deps.store ?? publishStore();
  const now = (deps.now ?? (() => new Date()))();
  const indexing = deps.indexing ?? indexingStore();
  try {
    // Issue #251: an operator hold or take-down on a site that is already
    // paused (a billing pause took it down) records its cause, so the resume
    // webhook, which republishes only a site whose last unpublish cause is
    // `paused`, leaves it down. The status stays `paused`; nothing else moves.
    if (isOperatorCause(cause) && (await store.state(slug)).status === "paused") {
      // The same cause already on top is a repeat: nothing new to record.
      if ((await store.latestEvent(slug, "unpublish"))?.result === cause) return "not_live";
      await store.logEvent(slug, { action: "unpublish", result: cause, actor, siteRef: null, rules: [], at: now });
      const revoked = await revokeIndexQuietly(indexing, slug, actor, INDEX_REVOKE_REASON_FOR[cause], now);
      deps.onIndexRevoke?.(revoked);
      return "recorded";
    }
    // 0059: one transaction when the backend offers it.
    if (indexing.unpublishAndRevoke) {
      const one = await indexing.unpublishAndRevoke(slug, { status: STATUS_FOR[cause], cause, actor, reason: INDEX_REVOKE_REASON_FOR[cause], at: now });
      if (one !== null) {
        if (one.outcome === "not_live") return "not_live";
        deps.onIndexRevoke?.(one.revoked ? "revoked" : "not_approved");
        return "unpublished";
      }
      // Null: the function is not applied yet. The separate writes below.
    }
    const state = await store.state(slug);
    if (state.status !== "live" && state.status !== "publishing") return "not_live";
    await store.setState(slug, { status: STATUS_FOR[cause] });
    await logQuietly(store, slug, { action: "unpublish", result: cause, actor, siteRef: null, rules: [], at: now });
    const revoked = await revokeIndexQuietly(indexing, slug, actor, INDEX_REVOKE_REASON_FOR[cause], now);
    deps.onIndexRevoke?.(revoked);
    return "unpublished";
  } catch (err) {
    await alertProductionError({ failure: "unpublish", route: "/publish/unpublish", slug, error: err });
    return "failed";
  }
}

/**
 * The plan states a published site is served on: active, and past due while
 * Stripe retries a failed payment (issue #52, Brendan 2026-10-18). The same
 * test as `s.state in ('active', 'past_due')` in `resolve_published_tenant`
 * and `resolve_custom_domain` (migration 0035). A canceled plan is never served.
 */
export function servesPlanState(state: SubscriptionRecord["state"]): boolean {
  return state === "active" || state === "past_due";
}

/** Whether the tenant reads as live to the owner: status live, published, on a plan the site is served on. */
export function isLiveForOwner(state: { status: TenantStatus; publishedAt: string | null }, sub: Pick<SubscriptionRecord, "state">): boolean {
  return state.status === "live" && state.publishedAt !== null && servesPlanState(sub.state);
}

/**
 * Clears the index approval if one is set. Never throws and never decides
 * the unpublish (ADR-0024's posture), but a failure is not silent: ops gets
 * the production error alert (at most once an hour) and the caller gets
 * `failed` for its audit row. `clearIndexApprovalOnPublish` then refuses to
 * put the site back live while the approval is still there.
 */
async function revokeIndexQuietly(indexing: IndexingTable, slug: string, actor: string, reason: string, at: Date): Promise<IndexRevokeOutcome> {
  try {
    if ((await indexing.state(slug)).approvedAt === null) return "not_approved";
    await indexing.revoke(slug, { actor, reason, at });
    return "revoked";
  } catch (err) {
    await alertProductionError({ failure: "unpublish", route: "/publish/unpublish/index-revoke", slug, error: err });
    return "failed";
  }
}

/**
 * The backstop before a site goes from not live to live (issue #41): any
 * index approval still on it is revoked with reason `republish`, so the
 * returning site is noindex until Brendan approves it again. A state read
 * that fails because the column is not there (0057 not applied, Postgres
 * 42703 or PostgREST's PGRST204, or a `Db` with no approval columns at all:
 * there is no approval to be stale) is `none`; any other read failure is
 * `failed`, since an approval may be there and unseen. An approval that is
 * there and cannot be revoked is `failed`. `failed` turns the publish into a
 * refusal, with the alert sent here.
 */
export async function clearIndexApprovalOnPublish(indexing: IndexingTable, slug: string, actor: string, at: Date): Promise<"cleared" | "none" | "failed"> {
  let approved: boolean;
  try {
    approved = (await indexing.state(slug)).approvedAt !== null;
  } catch (err) {
    if (isMissingIndexColumn(err)) return "none";
    await alertProductionError({ failure: "publish", route: "/publish/index-clear", slug, error: err });
    return "failed";
  }
  if (!approved) return "none";
  try {
    await indexing.revoke(slug, { actor, reason: "republish", at });
    return "cleared";
  } catch (err) {
    await alertProductionError({ failure: "publish", route: "/publish/index-clear", slug, error: err });
    return "failed";
  }
}

/**
 * Postgres `undefined_column` (42703), PostgREST's schema-cache miss for a
 * column (PGRST204), both meaning 0057 is not applied, or a `Db` that has no
 * approval columns at all (`IndexingUnavailableError`).
 */
export function isMissingIndexColumn(err: unknown): boolean {
  if (err instanceof IndexingUnavailableError) return true;
  return err instanceof DbError && (err.code === "42703" || err.code === "PGRST204");
}
