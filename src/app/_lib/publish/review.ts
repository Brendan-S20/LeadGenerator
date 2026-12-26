import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import type { ServedGateAuditSource } from "@/app/_lib/ops/served-gate-audit";
import { PUBLISH_LIVE } from "@/app/control/_components/launch-flags";
import type { PublishLineCode } from "./copy";
import { defaultPublishSource, readPublishable, type PublishableSite } from "./pages";
import { isLiveForOwner, ownerPublishHold, publishSite, servedIsUnpublished, type OwnerHoldReason, type PublishDeps } from "./publish";
import { publishStore, type PublishStore } from "./store";
import { indexApproval, payingForListing, siteListed } from "@/app/_lib/indexing/approve";
import { approveListingAsOwner, ownerListingHeld, ownerListingOn, type OwnerListingDeps } from "@/app/_lib/indexing/owner-listing";

/**
 * The owner's review step on /account (ADR-0034 decision 3). The owner sees
 * a link to every page that will publish, rendered as it will publish
 * (`readPublishable`, opened on the preview host with `view=publish`, behind
 * the same share token as the preview), confirms them, and the confirmation
 * is recorded with the account id, the signed-in address and the time.
 *
 * A confirmation counts only for the version and the bytes it was made on:
 * a regenerate, a photo promote or a fact change makes it stale, and the
 * owner reviews again.
 */

/** The query flag that asks the site route for the publish render of a page. */
export const PUBLISH_VIEW_PARAM = "view";
export const PUBLISH_VIEW_VALUE = "publish";

export type OwnerPublishView =
  /** No active plan, or nothing to show. */
  | { readonly kind: "hidden" }
  /** The site is public. */
  | {
      readonly kind: "live";
      readonly publishedAt: string;
      /** Issue #41: absent while `PUBLIC_SITES_INDEXABLE` is off, or when listing is not the owner's to approve right now. */
      readonly listing?: OwnerListingView;
    }
  /** Active plan, but the pages cannot be shown (no built site, facts moved on, a read failed, no share secret). */
  | { readonly kind: "unavailable" }
  /** Issue #251: ops took the site offline, or a take-down request is open. No form: only an operator can publish it. */
  | { readonly kind: "held"; readonly reason: OwnerHoldReason }
  | {
      readonly kind: "review";
      readonly pages: ReadonlyArray<{ readonly path: string; readonly title: string; readonly href: string }>;
      /** When the owner confirmed these exact pages, or null. */
      readonly confirmedAt: string | null;
      /** `PUBLISH_LIVE` is false: publishing refuses, and the page says so. */
      readonly hold: boolean;
    };

/** Listed already, or the box the owner ticks to approve it, with every page as it is live. */
export type OwnerListingView =
  | { readonly kind: "listed" }
  | { readonly kind: "offer"; readonly pages: ReadonlyArray<{ readonly path: string; readonly title: string; readonly href: string }> };

export interface ReviewDeps {
  readonly store?: PublishStore;
  readonly source?: ServedGateAuditSource;
  /** Omitted, `PUBLISH_LIVE`. */
  readonly live?: boolean;
  /** Issue #251: open take-down requests. Omitted, the take-down store's per-tenant count. */
  readonly openTakedowns?: (slug: string) => Promise<number>;
  /** Issue #41: omitted, `PUBLIC_SITES_INDEXABLE`. */
  readonly listing?: OwnerListingDeps;
}

/** `https://<slug>.<root><path>?k=<token>&view=publish`. */
export function reviewHref(slug: string, root: string, token: string, path: string): string {
  const url = new URL(`https://${slug}.${root}`);
  url.pathname = path;
  url.searchParams.set("k", token);
  url.searchParams.set(PUBLISH_VIEW_PARAM, PUBLISH_VIEW_VALUE);
  return url.toString();
}

export async function ownerPublishView(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state">,
  link: { readonly root: string; readonly token: string | null },
  deps: ReviewDeps = {},
): Promise<OwnerPublishView> {
  const store = deps.store ?? publishStore();
  try {
    const state = await store.state(slug);
    // A live site whose served version no publish names goes on to the review:
    // publishing it is the way back. A read that fails leaves it reading live.
    if (isLiveForOwner(state, subscription)) {
      const source = deps.source ?? defaultPublishSource();
      const unnamed = subscription.state === "active" && (await servedIsUnpublished(slug, store, source).catch(() => false));
      if (!unnamed) {
        const listing = await ownerListingView(slug, subscription, link.root, store, deps);
        return { kind: "live", publishedAt: state.publishedAt!, ...(listing ? { listing } : {}) };
      }
    }
    if (subscription.state !== "active") return { kind: "hidden" };
    // Issue #251: the same hold the publish step enforces, shown before any form.
    const hold = await ownerPublishHold(slug, { store, ...(deps.openTakedowns ? { openTakedowns: deps.openTakedowns } : {}) });
    if (hold !== null) return { kind: "held", reason: hold };
    if (link.token === null) return { kind: "unavailable" };
    const read = await readPublishable(slug, deps.source ?? defaultPublishSource());
    if (!read.ok) return { kind: "unavailable" };
    const review = await store.latestReview(slug);
    const current = review !== null && review.siteRef === read.site.ref && review.pagesSha256 === read.site.sha256;
    return {
      kind: "review",
      pages: read.site.index.map((p) => ({ path: p.path, title: p.title, href: reviewHref(slug, link.root, link.token!, p.path) })),
      confirmedAt: current ? review.confirmedAt : null,
      hold: !(deps.live ?? PUBLISH_LIVE),
    };
  } catch {
    return { kind: "unavailable" };
  }
}

/** What a live site's owner sees about search. Null when the switch is off or listing cannot be approved now. Never throws. */
async function ownerListingView(slug: string, subscription: Pick<SubscriptionRecord, "state">, root: string, store: PublishStore, deps: ReviewDeps): Promise<OwnerListingView | null> {
  const listing: OwnerListingDeps = { publish: store, ...(deps.source ? { source: deps.source } : {}), ...(deps.openTakedowns ? { openTakedowns: deps.openTakedowns } : {}), ...deps.listing };
  if (!ownerListingOn(listing)) return null;
  try {
    const read = await readPublishable(slug, deps.source ?? defaultPublishSource());
    if (!read.ok || (await store.latestEvent(slug, "publish"))?.siteRef !== read.site.ref) return null;
    if (await siteListed(slug, await indexApproval(slug, listing), read.site, { publish: store, enabled: true })) return { kind: "listed" };
    if (subscription.state !== "active" || !(await payingForListing(slug, read.site)) || (await ownerListingHeld(slug, listing))) return null;
    return { kind: "offer", pages: read.site.index.map((p) => ({ path: p.path, title: p.title, href: `https://${slug}.${root}${p.path}` })) };
  } catch {
    return null;
  }
}

/**
 * The owner's approval on a site that is already public (issue #41): the
 * business bought a site we had published, a paused plan came back, or the
 * first payment landed after the publish. The review of the live pages is
 * recorded first, so the approval always names a version the owner saw.
 */
export async function ownerApproveListing(slug: string, who: { readonly accountId: string; readonly email: string }, attested: boolean, deps: ReviewDeps & { readonly now?: () => Date } = {}): Promise<PublishLineCode> {
  const listing: OwnerListingDeps = { ...(deps.store ? { publish: deps.store } : {}), ...(deps.source ? { source: deps.source } : {}), ...(deps.openTakedowns ? { openTakedowns: deps.openTakedowns } : {}), ...(deps.now ? { now: deps.now } : {}), ...deps.listing };
  if (!ownerListingOn(listing)) return "listing_refused";
  if (!attested) return "review_needed";
  const store = deps.store ?? publishStore();
  try {
    if ((await store.state(slug)).status !== "live") return "listing_refused";
    const read = await readPublishable(slug, deps.source ?? defaultPublishSource());
    if (!read.ok || (await store.latestEvent(slug, "publish"))?.siteRef !== read.site.ref) return "listing_refused";
  } catch {
    return "listing_refused";
  }
  const confirmed = await confirmReview(slug, who, { store, ...(deps.source ? { source: deps.source } : {}), ...(deps.now ? { now: deps.now } : {}) });
  if (confirmed !== "recorded" && confirmed !== "already_current") return "listing_refused";
  return (await approveListingAsOwner(slug, who.accountId, listing)) === "listed" ? "listed" : "listing_refused";
}

/**
 * The owner's "Confirm and publish": the box must be ticked, the plan must be
 * active, then the confirmation is recorded and the publish is tried. Under
 * the launch hold the confirmation still records and the publish refuses
 * `launch_hold`, so the owner's review is kept for the day publishing opens.
 * Returns the code the page turns into its line.
 */
export async function ownerPublish(
  slug: string,
  who: { readonly accountId: string; readonly email: string },
  attested: boolean,
  deps: PublishDeps & { readonly listing?: OwnerListingDeps } = {},
): Promise<PublishLineCode> {
  if (!attested) return "review_needed";
  let sub: SubscriptionRecord;
  try {
    sub = await (deps.subscription ?? ((s: string) => loadSubscription(s)))(slug);
  } catch {
    return "unavailable";
  }
  if (sub.state !== "active") return "plan_not_active";
  const confirmed = await confirmReview(slug, who, {
    ...(deps.store ? { store: deps.store } : {}),
    ...(deps.source ? { source: deps.source } : {}),
    ...(deps.now ? { now: deps.now } : {}),
  });
  if (confirmed === "no_site") return "no_site";
  if (confirmed === "unavailable") return "unavailable";
  const outcome = await publishSite(slug, `owner:${who.accountId}`.slice(0, 128), { ...deps, subscription: async () => sub });
  if (!outcome.ok) return outcome.reason;
  // Issue #41: with the switch on, the box the owner just ticked also says search engines can list
  // the pages. The site is public either way; if this does not take, the live site offers it again.
  await approveListingAsOwner(slug, who.accountId, {
    ...(deps.store ? { publish: deps.store } : {}),
    ...(deps.source ? { source: deps.source } : {}),
    ...(deps.indexing ? { store: deps.indexing } : {}),
    ...(deps.openTakedowns ? { openTakedowns: deps.openTakedowns } : {}),
    ...(deps.now ? { now: deps.now } : {}),
    ...deps.listing,
  });
  return "live";
}

export type ConfirmOutcome = "recorded" | "already_current" | "no_site" | "unavailable";

/** Records the owner's confirmation of the pages as they publish now. One row per distinct version and bytes. */
export async function confirmReview(
  slug: string,
  who: { readonly accountId: string; readonly email: string },
  deps: { readonly store?: PublishStore; readonly source?: ServedGateAuditSource; readonly now?: () => Date } = {},
): Promise<ConfirmOutcome> {
  const store = deps.store ?? publishStore();
  let site: PublishableSite;
  try {
    const read = await readPublishable(slug, deps.source ?? defaultPublishSource());
    if (!read.ok) return "no_site";
    site = read.site;
  } catch {
    return "no_site";
  }
  try {
    const latest = await store.latestReview(slug);
    if (latest && latest.siteRef === site.ref && latest.pagesSha256 === site.sha256 && latest.accountId === who.accountId) return "already_current";
    await store.recordReview(slug, {
      accountId: who.accountId,
      ownerEmail: who.email,
      siteRef: site.ref,
      pagesSha256: site.sha256,
      paths: site.index.map((p) => p.path),
      confirmedAt: (deps.now ?? (() => new Date()))(),
    });
    return "recorded";
  } catch {
    return "unavailable";
  }
}
