import { loadFactsGate } from "@/app/_lib/accounts/fact-confirm";
import { ownerFactsReview, type OwnerFactsReview } from "@/app/_lib/ops/fact-edit-view";
import type { ServedGateAuditSource } from "@/app/_lib/ops/served-gate-audit";
import { servesAsOutreach } from "@/app/_lib/publish/outreach";
import { defaultPublishSource, gatePublishable, readPublishable, type PublishGateResult } from "@/app/_lib/publish/pages";
import { publishStore, type PublishStore } from "@/app/_lib/publish/store";
import { isSampleSlug } from "@/lib/pipeline/fixture-samples";
import type { BusinessFacts } from "@/lib/schemas/site";
import { NOT_APPROVED, type IndexApprovalEventRow, type IndexApprovalState, type IndexingTable } from "@/lib/providers/db/indexing";
import type { TenantStatus } from "@/lib/providers/db/types";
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
 *                      take-down request (`takedown_request`) and the
 *                      operator's Take offline (its cause). Clears both
 *                      columns and writes one `revoke` row with the reason.
 *   `indexApproval`    the columns, read for serving. Never throws: an
 *                      unreadable record (0057 not applied, a store fault)
 *                      is not approved.
 *   `siteIndexable`    the verdict the site route serves from: approved, and
 *                      for a prospect (outreach) site also
 *                      `PROSPECT_SITES_PUBLIC`. `PUBLIC_SITES_INDEXABLE` no
 *                      longer plays a part: it was one switch for every site,
 *                      and Brendan's decision is one approval per site.
 */

export type IndexApproveRefusal = "sample" | "not_live" | "no_site" | "facts_changed" | "qa_blocked" | "unavailable";

export type IndexApproveOutcome =
  | { readonly ok: true; readonly paths: readonly string[]; readonly at: string }
  | { readonly ok: false; readonly reason: IndexApproveRefusal; readonly rules: readonly string[] };

export type IndexRevokeReason = "operator" | "takedown_request" | "operator_hold" | "owner_takedown_request";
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

// ------------------------------------------------------------- the review

/** The confirmed facts the LocalBusiness JSON-LD is built from, as the approval screen lists them. */
export type FactLine = { readonly label: string; readonly value: string };

export function jsonLdFactLines(facts: BusinessFacts): FactLine[] {
  const address = [facts.street, [facts.city, facts.region].filter(Boolean).join(", "), facts.postalCode].filter((s) => s && s.trim() !== "").join(", ");
  const hours = facts.hours ? Object.entries(facts.hours).map(([d, h]) => `${d} ${h}`).join("; ") : "";
  return [
    { label: "Name", value: facts.displayName },
    { label: "Phone", value: facts.phone ?? "" },
    { label: "Address", value: address },
    { label: "Hours", value: hours },
    { label: "Service area", value: facts.serviceArea.join(", ") },
  ];
}

export interface IndexingReview {
  readonly slug: string;
  readonly status: TenantStatus | null;
  readonly approval: IndexApprovalState;
  /** Whether this is an unclaimed prospect's outreach site. */
  readonly outreach: boolean;
  readonly prospectPublic: boolean;
  /** What the public host sends now. */
  readonly indexable: boolean;
  /** The exact pages, in the site's order, or null when no publishable site exists. */
  readonly pages: ReadonlyArray<{ readonly path: string; readonly title: string }> | null;
  readonly pagesReason: "no_site" | "facts_changed" | null;
  readonly qa: PublishGateResult | null;
  readonly facts: readonly FactLine[] | null;
  /** The owner's confirmation of those facts (`FACT_CONFIRM_STEP_ENABLED`). */
  readonly factsReview: { readonly facts: OwnerFactsReview; readonly confirmedAt: string | null };
  readonly events: readonly IndexApprovalEventRow[];
  /** Approve is offered only when every one of these holds. */
  readonly canApprove: boolean;
}

/** Everything the ops approval screen shows. Reads only, never writes. */
export async function indexingReview(slug: string, deps: IndexingDeps & { readonly factsGate?: typeof loadFactsGate } = {}): Promise<IndexingReview> {
  const publish = deps.publish ?? publishStore();
  const store = deps.store ?? indexingStore();
  const prospectPublic = deps.prospectPublic ?? PROSPECT_SITES_PUBLIC;
  let status: TenantStatus | null = null;
  try {
    status = (await publish.state(slug)).status;
  } catch {
    status = null;
  }
  const approval = await indexApproval(slug, { store });
  const outreach = await servesAsOutreach(slug, { store: publish });
  let events: IndexApprovalEventRow[] = [];
  try {
    events = await store.events(slug);
  } catch {
    events = [];
  }
  let factsReview: IndexingReview["factsReview"] = { facts: "unavailable", confirmedAt: null };
  try {
    factsReview = ownerFactsReview(await (deps.factsGate ?? loadFactsGate)(slug));
  } catch {
    // unavailable
  }
  const source = deps.source ?? defaultPublishSource();
  const read = await readPublishable(slug, source);
  let qa: PublishGateResult | null = null;
  if (read.ok) {
    try {
      qa = await gatePublishable(slug, read.site, source);
    } catch {
      qa = { passed: false, rules: [] };
    }
  }
  return {
    slug,
    status,
    approval,
    outreach,
    prospectPublic,
    indexable: siteIndexable(approval, { outreach, prospectPublic }),
    pages: read.ok ? read.site.index : null,
    pagesReason: read.ok ? null : read.reason === "facts_changed" ? "facts_changed" : "no_site",
    qa,
    facts: read.ok ? jsonLdFactLines(read.site.record.facts) : null,
    factsReview,
    events,
    canApprove: status === "live" && read.ok && qa !== null && qa.passed && !isSampleSlug(slug),
  };
}
