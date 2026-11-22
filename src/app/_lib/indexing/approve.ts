import { purgeTenantCache } from "@/app/_lib/tenant-cache";
import type { ServedGateAuditSource } from "@/app/_lib/ops/served-gate-audit";
import { defaultPublishSource, gatePublishable, readPublishable } from "@/app/_lib/publish/pages";
import { publishStore, type PublishStore } from "@/app/_lib/publish/store";
import { isSampleSlug } from "@/lib/pipeline/fixture-samples";
import { NOT_APPROVED, type IndexApprovalState, type IndexingTable } from "@/lib/providers/db/indexing";
import { PROSPECT_SITES_PUBLIC } from "./flag";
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
 *   `siteIndexable`    the verdict the site route serves from: approved, and
 *                      for a prospect (outreach) site also
 *                      `PROSPECT_SITES_PUBLIC`. `PUBLIC_SITES_INDEXABLE` no
 *                      longer plays a part: it was one switch for every site,
 *                      and Brendan's decision is one approval per site.
 *
 * The ops approval screen's read (`indexingReview`) lives in
 * `@/app/_lib/ops/indexing-review`, because it reads the owner's fact
 * confirmation and nothing on a serving path may (attestations.test.ts).
 * Only Brendan's operator may approve (`./approver.ts`); the console write
 * enforces it, this module does not know who is calling.
 */

export type IndexApproveRefusal = "sample" | "not_live" | "no_site" | "facts_changed" | "qa_blocked" | "unavailable";

export type IndexApproveOutcome =
  | { readonly ok: true; readonly paths: readonly string[]; readonly at: string }
  | { readonly ok: false; readonly reason: IndexApproveRefusal; readonly rules: readonly string[] };

export type IndexRevokeReason = "operator" | "takedown_request" | "operator_hold" | "owner_takedown_request" | "billing_unpublish" | "republish";
export type IndexRevokeOutcome = "revoked" | "not_approved" | "failed";

export interface IndexingDeps {
  readonly store?: IndexingTable;
  readonly publish?: PublishStore;
  readonly source?: ServedGateAuditSource;
  /** Omitted, `PROSPECT_SITES_PUBLIC`. */
  readonly prospectPublic?: boolean;
  readonly now?: () => Date;
}

export async function approveIndexing(slug: string, actor: string, deps: IndexingDeps = {}): Promise<IndexApproveOutcome> {
  if (isSampleSlug(slug)) return { ok: false, reason: "sample", rules: [] };
  const now = (deps.now ?? (() => new Date()))();
  try {
    if ((await (deps.publish ?? publishStore()).state(slug)).status !== "live") return { ok: false, reason: "not_live", rules: [] };
    const source = deps.source ?? defaultPublishSource();
    const read = await readPublishable(slug, source);
    if (!read.ok) return { ok: false, reason: read.reason === "facts_changed" ? "facts_changed" : "no_site", rules: [] };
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

/** Whether a published page may send `index, follow`. Pure. */
export function siteIndexable(state: IndexApprovalState, site: { readonly outreach: boolean; readonly prospectPublic?: boolean }): boolean {
  if (state.approvedAt === null || state.approvedBy === null) return false;
  return !site.outreach || (site.prospectPublic ?? PROSPECT_SITES_PUBLIC);
}
