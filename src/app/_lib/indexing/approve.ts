import { purgeTenantCache } from "@/app/_lib/tenant-cache";
import type { ServedGateAuditSource } from "@/app/_lib/ops/served-gate-audit";
import { defaultPublishSource, gatePublishable, readPublishable } from "@/app/_lib/publish/pages";
import { publishStore, type PublishStore } from "@/app/_lib/publish/store";
import { isSampleSlug } from "@/lib/pipeline/fixture-samples";
import { NOT_APPROVED, type IndexApprovalState, type IndexingTable } from "@/lib/providers/db/indexing";
import { MEDIA_SWAP_PUBLISH_ACTOR } from "@/app/_lib/publish/media-republish";
import { FACTS_CONFIRM_PUBLISH_ACTOR } from "@/app/_lib/publish/republish";
import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { getsShareCard } from "@/app/_lib/share-card/paying";
import type { PublishableSite } from "@/app/_lib/publish/pages";
import { internalTenant } from "@/app/_lib/analytics/server";
import { TEST_SITE_SLUGS } from "@/app/_lib/test-site/switch";
import { PUBLIC_SITES_INDEXABLE } from "@/app/control/_components/launch-flags";
import { indexingStore } from "./store";

/**
 * Brendan's per-site index approval (issue #41, ADR-0055). Three verbs and
 * one verdict:
 *
 *   `approveIndexing`  the ops-only approve. Refused unless the site is live
 *                      (published), its publishable pages exist for the
 *                      record's current facts, and the QA gate passes on the
 *                      publish surface. Then both tenant columns are set and
 *                      one `approve` row names the page paths it covers. No
 *                      bulk action, no auto-approve: one slug, one operator.
 *   `revokeIndexing`   one click, or the system's own revoke: a logged
 *                      take-down request (`takedown_request`) and every
 *                      unpublish (`unpublishTenant`: the operator's cause, or
 *                      `billing_unpublish` for a pause or cancel, Brendan's
 *                      decision of 2026-11-11). Clears both columns and writes
 *                      one `revoke` row with the reason.
 *   `indexApproval`    the columns, read for serving. Never throws: an
 *                      unreadable record (0057 not applied, a store fault)
 *                      is not approved.
 *   `siteListed`       the verdict the site route serves from, read per
 *                      request (ADR-0055, amendment of 2026-12-26): the
 *                      switch is on, the approval on the record is the
 *                      owner's own (`isOwnerApproval`), the site is a paying customer's
 *                      (`payingForListing`: claimed, live-mode plan that
 *                      is active or past due, a live invoice that took money,
 *                      never a sample, a test tenant, one of our own test
 *                      sites or a fixture replay),
 *                      and the owner approved the version being served
 *                      (`ownerApprovedVersion`). An outreach site has no
 *                      plan, so it is never listed, approved or not.
 *
 * Who approves: only the owner, from /account, while `PUBLIC_SITES_INDEXABLE`
 * is on (`./owner-listing.ts`). With the switch off nothing is listed at all.
 * An operator's approval, old or new, never lists a site: it only lifts an
 * operator's own revoke, so the owner is offered the box again. Neither can
 * approve a site that fails the paying and reviewed tests, and a new approval
 * also needs the plan to be active, not past due.
 *
 * The ops approval screen's read (`indexingReview`) lives in
 * `@/app/_lib/ops/indexing-review`, because it reads the owner's fact
 * confirmation and nothing on a serving path may (attestations.test.ts).
 * Only Brendan's operator may approve (`./approver.ts`); the console write
 * enforces it, this module does not know who is calling.
 */

export type IndexApproveRefusal = "sample" | "not_live" | "no_site" | "facts_changed" | "qa_blocked" | "not_paying" | "not_reviewed" | "owner_approved" | "unavailable";

export type IndexApproveOutcome =
  | { readonly ok: true; readonly paths: readonly string[]; readonly at: string }
  | { readonly ok: false; readonly reason: IndexApproveRefusal; readonly rules: readonly string[] };

export type IndexRevokeReason = "operator" | "takedown_request" | "operator_hold" | "owner_takedown_request" | "billing_unpublish" | "republish";
export type IndexRevokeOutcome = "revoked" | "not_approved" | "failed";

export interface IndexingDeps {
  /** Omitted, `PUBLIC_SITES_INDEXABLE`. */
  readonly enabled?: boolean;
  readonly store?: IndexingTable;
  readonly publish?: PublishStore;
  readonly source?: ServedGateAuditSource;
  readonly now?: () => Date;
}

export async function approveIndexing(slug: string, actor: string, deps: IndexingDeps = {}): Promise<IndexApproveOutcome> {
  if (isSampleSlug(slug)) return { ok: false, reason: "sample", rules: [] };
  const now = (deps.now ?? (() => new Date()))();
  try {
    const publish = deps.publish ?? publishStore();
    if ((await publish.state(slug)).status !== "live") return { ok: false, reason: "not_live", rules: [] };
    const source = deps.source ?? defaultPublishSource();
    const read = await readPublishable(slug, source);
    if (!read.ok) return { ok: false, reason: read.reason === "facts_changed" ? "facts_changed" : "no_site", rules: [] };
    if ((await loadSubscription(slug)).state !== "active" || !(await payingForListing(slug, read.site))) return { ok: false, reason: "not_paying", rules: [] };
    if (!(await ownerApprovedVersion(slug, read.site.ref, publish))) return { ok: false, reason: "not_reviewed", rules: [] };
    // An operator's row over the owner's own approval would unlist the site.
    if (!actor.startsWith(OWNER_ACTOR) && isOwnerApproval(await (deps.store ?? indexingStore()).state(slug))) return { ok: false, reason: "owner_approved", rules: [] };
    const qa = await gatePublishable(slug, read.site, source);
    if (!qa.passed) return { ok: false, reason: "qa_blocked", rules: qa.rules };
    const paths = read.site.index.map((p) => p.path);
    await (deps.store ?? indexingStore()).approve(slug, { actor, paths, at: now });
    // Issue #283: the cached page's robots header and meta change with the approval.
    await purgeTenantCache(slug);
    return { ok: true, paths, at: now.toISOString() };
  } catch {
    return { ok: false, reason: "unavailable", rules: [] };
  }
}

export async function revokeIndexing(slug: string, actor: string, reason: IndexRevokeReason, deps: IndexingDeps = {}): Promise<IndexRevokeOutcome> {
  const now = (deps.now ?? (() => new Date()))();
  const store = deps.store ?? indexingStore();
  try {
    if ((await store.state(slug)).approvedAt === null) return "not_approved";
    await store.revoke(slug, { actor, reason, at: now });
    await purgeTenantCache(slug);
    return "revoked";
  } catch {
    return "failed";
  }
}

/** The approval columns for serving. Never throws. */
export async function indexApproval(slug: string, deps: IndexingDeps = {}): Promise<IndexApprovalState> {
  try {
    return await (deps.store ?? indexingStore()).state(slug);
  } catch {
    return NOT_APPROVED;
  }
}

/**
 * A paying customer's site (`getsShareCard`), and not one of our own test
 * sites. Those are refused by name too, because one can sit on a real
 * live-mode plan and be charged like a customer.
 */
export async function payingForListing(slug: string, site: Pick<PublishableSite, "record" | "channel">): Promise<boolean> {
  if (TEST_SITE_SLUGS.includes(slug) || internalTenant(slug)) return false;
  return (await getsShareCard(slug, site)) && planRunsPaid(await loadSubscription(slug));
}

/**
 * Whether the plan running now is paid and not paused, from the order of the
 * billing ledger (`processedEventKeys`, grow-only, oldest first). The stored
 * state alone cannot say either: a paused plan still reads `active`, and the
 * receipts keep the invoices of a plan canceled before this one. So a paid
 * live invoice must come after the last cancel, and the newest pause, resume
 * or cancel must not be a pause. This holds even when the write that takes a
 * paused site down failed.
 */
export function planRunsPaid(record: Pick<SubscriptionRecord, "processedEventKeys" | "receipts">): boolean {
  const keys = record.processedEventKeys;
  const last = (kind: "pause" | "resume" | "cancel") => keys.reduce((at, k, i) => (k.startsWith(`steps_pending:${kind}:`) ? i : at), -1);
  const canceled = last("cancel");
  if (last("pause") > Math.max(last("resume"), canceled)) return false;
  return record.receipts.some((r) => r.type === "invoice.paid" && r.live === true && r.amountPaidCents > 0 && (canceled === -1 || keys.lastIndexOf(r.key) > canceled));
}

/**
 * Whether the owner approved `ref`, and it is the version the last publish
 * put live: their review names it ("Confirm and publish"), or that publish
 * was their own "Confirm and Publish" on a fact change (issue #520). An
 * outreach publish an owner later bought has neither until they review it.
 */
export async function ownerApprovedVersion(slug: string, ref: string, publish: PublishStore = publishStore()): Promise<boolean> {
  const live = await publish.latestEvent(slug, "publish");
  if (live?.siteRef !== ref) return false;
  if (live.actor === FACTS_CONFIRM_PUBLISH_ACTOR) return true;
  return (await publish.latestReview(slug))?.siteRef === ref;
}

/**
 * Whether `ref` went live by a photo swap made after the owner's approval.
 * Any other new version clears that approval as it publishes
 * (`clearIndexApprovalOnPublish`) or is the owner's own confirmed change, so
 * what is live is the version they approved with only its photos changed. A
 * swap made before the approval does not count.
 */
async function photosOnlySince(slug: string, ref: string, state: IndexApprovalState, publish: PublishStore = publishStore()): Promise<boolean> {
  const live = await publish.latestEvent(slug, "publish");
  return live?.siteRef === ref && live.actor === MEDIA_SWAP_PUBLISH_ACTOR && state.approvedAt !== null && Date.parse(live.at) >= Date.parse(state.approvedAt);
}

/** The actor prefix of an approval the owner gave on /account. */
export const OWNER_ACTOR = "owner:";

/** Whether the approval on the record is the owner's own. Any other, whenever it was made, lists nothing. */
export function isOwnerApproval(state: IndexApprovalState): boolean {
  return state.approvedAt !== null && state.approvedBy !== null && state.approvedBy.startsWith(OWNER_ACTOR);
}

/** Whether this published site is listed: robots, canonical, robots.txt and the sitemap all follow it. Never throws; unread is not listed. */
export async function siteListed(slug: string, state: IndexApprovalState, site: Pick<PublishableSite, "ref" | "record" | "channel">, deps: Pick<IndexingDeps, "publish" | "enabled"> = {}): Promise<boolean> {
  if (!(deps.enabled ?? PUBLIC_SITES_INDEXABLE) || !isOwnerApproval(state)) return false;
  try {
    return (await payingForListing(slug, site)) && ((await ownerApprovedVersion(slug, site.ref, deps.publish)) || (await photosOnlySince(slug, site.ref, state, deps.publish)));
  } catch {
    return false;
  }
}
