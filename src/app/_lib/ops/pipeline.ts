import { CUSTOMER_STAGES, type CustomerStage } from "@/app/_lib/status/model";
import type { SiteStatusSummary } from "./site-status";

/**
 * Home's pipeline (issue #169): a compact count per stage and per site
 * visibility, in the status model's words. Pure: `collectDashboard` hands
 * it the stage of every prospect (null where the status could not be read),
 * the site summary it already derived, and the count of start requests.
 *
 * The six tiles the issue names: new requests, drafts, awaiting review,
 * outreach sites, paid live sites, paused or offline. Outreach and paid live
 * are never one number (issue #168). "Drafts" is the Draft ready stage: a
 * site is generated and the business has not seen it; a private draft that
 * is still generating is Researching and sits in the diagnostics counts.
 */

export interface PipelineView {
  /** Start requests held, or null when the store could not be read. */
  readonly newRequests: number | null;
  readonly byStage: Readonly<Record<CustomerStage, number>>;
  /** Prospects whose stage could not be read. */
  readonly unreadStages: number;
  readonly site: SiteStatusSummary | null;
}

export function pipelineOf(stages: readonly (CustomerStage | null)[], site: SiteStatusSummary | null, newRequests: number | null): PipelineView {
  const byStage = Object.fromEntries(CUSTOMER_STAGES.map((s) => [s, 0])) as Record<CustomerStage, number>;
  let unreadStages = 0;
  for (const stage of stages) {
    if (stage === null) unreadStages += 1;
    else byStage[stage] += 1;
  }
  return { newRequests, byStage, unreadStages, site };
}

export interface PipelineTile {
  readonly key: string;
  readonly label: string;
  readonly count: number | null;
  readonly href: string;
}

/** The six tiles, in order. A null count reads "not read" on the page. */
export function pipelineTiles(view: PipelineView): readonly PipelineTile[] {
  const site = view.site;
  return [
    { key: "new", label: "New requests", count: view.newRequests, href: "/ops/requests" },
    { key: "drafts", label: "Drafts", count: view.byStage.draft_ready, href: "/ops/businesses?status=private_draft" },
    { key: "awaiting", label: "Awaiting review", count: view.byStage.awaiting_business_review, href: "/ops/businesses" },
    { key: "outreach", label: "Outreach sites", count: site ? site.outreach : null, href: "/ops/businesses?status=outreach" },
    { key: "paid", label: "Paid live sites", count: site ? site.customerLive : null, href: "/ops/businesses?status=customer_live" },
    { key: "offline", label: "Paused or offline", count: site ? site.offline : null, href: "/ops/businesses?status=offline" },
  ];
}
