import { loadFactsGate } from "@/app/_lib/accounts/fact-confirm";
import { indexApproval, isOwnerApproval, ownerApprovedVersion, payingForListing, siteListed, type IndexingDeps } from "@/app/_lib/indexing/approve";
import { loadSubscription } from "@/app/_lib/billing/store";
import { PUBLIC_SITES_INDEXABLE } from "@/app/control/_components/launch-flags";
import { indexingStore } from "@/app/_lib/indexing/store";
import { ownerFactsReview, type OwnerFactsReview } from "@/app/_lib/ops/fact-edit-view";
import { servesAsOutreach } from "@/app/_lib/publish/outreach";
import { defaultPublishSource, gatePublishable, readPublishable, type PublishGateResult } from "@/app/_lib/publish/pages";
import { publishStore } from "@/app/_lib/publish/store";
import { isSampleSlug } from "@/lib/pipeline/fixture-samples";
import type { BusinessFacts } from "@/lib/schemas/site";
import type { IndexApprovalEventRow, IndexApprovalState } from "@/lib/providers/db/indexing";
import type { TenantStatus } from "@/lib/providers/db/types";

/**
 * Everything the ops approval screen shows (issue #41, ADR-0055), read only:
 * the site's status, the approval, the exact pages, the QA gate result, the
 * facts the LocalBusiness markup is built from, the owner's confirmation of
 * those facts and the approve/revoke history. It reads the fact confirmation
 * gate (`loadFactsGate`) to say whether the owner confirmed the facts, which
 * is why it lives here and not beside the serving verdict in
 * `@/app/_lib/indexing/approve`: nothing that serves a page may import that
 * store (attestations.test.ts). It builds no page and reads no note.
 */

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
  /** A live-mode plan that is active and has been paid for, and never a sample or a test tenant. */
  readonly paying: boolean;
  /** Whether the owner approved the version that is live. */
  readonly ownerApproved: boolean;
  /** What the public host sends now. */
  readonly indexable: boolean;
  /** The exact pages, in the site's order, or null when no publishable site exists. */
  readonly pages: ReadonlyArray<{ readonly path: string; readonly title: string }> | null;
  readonly pagesReason: "no_site" | "facts_changed" | null;
  readonly qa: PublishGateResult | null;
  readonly facts: readonly FactLine[] | null;
  /** The owner's confirmation of those facts (`FACT_CONFIRM_STEP_ENABLED`). */
  readonly factsReview: { readonly facts: OwnerFactsReview; readonly confirmedAt: string | null };
  /** `PUBLIC_SITES_INDEXABLE`. Off, no site is listed. */
  readonly switchOn: boolean;
  readonly events: readonly IndexApprovalEventRow[];
  /** Approve is offered only when every one of these holds. */
  readonly canApprove: boolean;
}

export async function indexingReview(slug: string, deps: IndexingDeps & { readonly factsGate?: typeof loadFactsGate } = {}): Promise<IndexingReview> {
  const publish = deps.publish ?? publishStore();
  const store = deps.store ?? indexingStore();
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
  let paying = false;
  let ownerApproved = false;
  if (read.ok) {
    try {
      paying = (await loadSubscription(slug)).state === "active" && (await payingForListing(slug, read.site));
      ownerApproved = await ownerApprovedVersion(slug, read.site.ref, publish);
    } catch {
      // Unread is not eligible.
    }
  }
  return {
    slug,
    status,
    approval,
    outreach,
    paying,
    ownerApproved,
    switchOn: deps.enabled ?? PUBLIC_SITES_INDEXABLE,
    indexable: status === "live" && !outreach && read.ok && (await siteListed(slug, approval, read.site, { publish, enabled: deps.enabled ?? PUBLIC_SITES_INDEXABLE })),
    pages: read.ok ? read.site.index : null,
    pagesReason: read.ok ? null : read.reason === "facts_changed" ? "facts_changed" : "no_site",
    qa,
    facts: read.ok ? jsonLdFactLines(read.site.record.facts) : null,
    factsReview,
    events,
    canApprove: status === "live" && read.ok && qa !== null && qa.passed && paying && ownerApproved && !isOwnerApproval(approval) && !isSampleSlug(slug),
  };
}
