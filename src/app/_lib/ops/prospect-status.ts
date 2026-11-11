import { loadFactsGate } from "@/app/_lib/accounts/fact-confirm";
import { approvalOf, customerStageOf, statusOf, type FactsGateKind, type PagesReviewKind, type StatusModel, type CustomerStage } from "@/app/_lib/status/model";
import type { ProspectRow } from "./prospects";
import type { SiteStatus } from "./site-status";

/**
 * The status model for one prospect, from the reads the ops pages already
 * do (issue #168): the prospect row, the site status (publish record and
 * plan), the confirm step's gate, and the owner's pages review. Nothing here
 * reads a store except `loadFactsKind`, which the list calls only for
 * claimed businesses (the one stage the gate decides).
 */

export type ProspectStatusRow = Pick<ProspectRow, "record" | "generation" | "subscriptionState">;

/** The confirm step's gate kind for a slug, or null when the read failed. */
export async function loadFactsKind(slug: string): Promise<FactsGateKind | null> {
  try {
    return (await loadFactsGate(slug)).kind;
  } catch {
    return null;
  }
}

/** The stage alone, for the list. Null when the site status could not be read. */
export function prospectStageOf(row: ProspectStatusRow, site: SiteStatus | null, facts: FactsGateKind | null): CustomerStage | null {
  if (!site || site.publish.bucket === "unread" || site.plan.status === "unread") return null;
  return customerStageOf({
    record: row.record,
    generation: row.generation,
    subscriptionState: row.subscriptionState,
    facts,
    tenantStatus: site.publish.tenantStatus,
    lastUnpublishResult: site.publish.lastUnpublishResult,
  });
}

/**
 * All four dimensions, for the detail page. The site dimension is the one
 * `loadSiteStatuses` already derived; the rest come from the same inputs.
 * Null when the site status could not be read, so the page says so instead
 * of guessing.
 */
export function prospectStatusOf(
  row: ProspectStatusRow,
  site: SiteStatus | null,
  facts: FactsGateKind | null,
  pagesReview: PagesReviewKind | null,
): StatusModel | null {
  const stage = prospectStageOf(row, site, facts);
  if (!site || stage === null || site.plan.status === "unread") return null;
  const approval = approvalOf({ facts, pagesReview });
  const publish = site.publish;
  // `statusOf` adds the unreviewed note to a paid site; reuse it for the site line only.
  const composed = statusOf({
    record: row.record,
    generation: row.generation,
    tenantStatus: publish.tenantStatus,
    publishedAt: publish.publishedAt,
    lastPublishResult: publish.bucket === "outreach" ? "outreach" : null,
    lastUnpublishResult: publish.lastUnpublishResult,
    subscriptionState: row.subscriptionState,
    subscriptionLive: site.plan.mode === null ? null : site.plan.mode === "live",
    testReceipts: site.plan.test,
    facts,
    pagesReview,
  });
  return {
    stage,
    site: { visibility: publish.visibility, cause: composed.site.cause ?? publish.cause, publishedAt: publish.publishedAt },
    approval,
    billing: { status: site.plan.status, test: site.plan.test, mode: site.plan.mode, paused: site.plan.paused },
  };
}

/** The pages review kind from the review row and the served version it must match. */
export function pagesReviewOf(review: { readonly siteRef: string } | null, servedRef: string | null | undefined): PagesReviewKind | null {
  if (servedRef === undefined) return null;
  if (!review) return "none";
  return review.siteRef === servedRef ? "current" : "stale";
}
