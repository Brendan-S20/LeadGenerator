import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { OwnerPublishView } from "@/app/_lib/publish/review";
import { publishStore, type PublishStore } from "@/app/_lib/publish/store";
import { ownerSiteStatusOf, siteStandingOf, type OwnerSiteStatus, type PagesApproval, type SiteStanding } from "@/app/_lib/status/model";

/**
 * The portal's "Is my site live?" answer for one tenant (issue #172): the
 * phase 1 site dimension (`siteStandingOf`) from the publish record the
 * review step already reads, and the pages approval from the review view the
 * page already built, said in owner words (`ownerSiteStatusOf`). A failed
 * publish read falls back to the review view alone, which never calls a site
 * live that is not. `servesNow` false (the page's `publicSiteServes` read)
 * says offline in place of live.
 */
export function pagesApprovalOf(view: OwnerPublishView): PagesApproval | null {
  if (view.kind !== "review") return null;
  return view.confirmedAt ? "approved" : "awaiting_review";
}

export async function ownerSiteOf(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "live">,
  view: OwnerPublishView,
  store: PublishStore = publishStore(),
  servesNow = true,
): Promise<OwnerSiteStatus> {
  let standing: SiteStanding;
  try {
    const [state, published, unpublished] = await Promise.all([store.state(slug), store.latestEvent(slug, "publish"), store.latestEvent(slug, "unpublish")]);
    standing = siteStandingOf({
      tenantStatus: state.status,
      publishedAt: state.publishedAt,
      lastPublishResult: published?.result ?? null,
      lastUnpublishResult: unpublished?.result ?? null,
      subscriptionState: subscription.state,
      subscriptionLive: subscription.live,
    });
  } catch {
    standing = { visibility: view.kind === "live" ? "customer_live" : "private_draft", cause: null, publishedAt: null };
  }
  // A live record whose served version the host cannot serve (`publicSiteServes`) is not live to a visitor.
  if (standing.visibility === "customer_live" && !servesNow) standing = { ...standing, visibility: "offline", cause: "not served: facts changed" };
  return ownerSiteStatusOf(standing, pagesApprovalOf(view), subscription.state, subscription.live);
}
