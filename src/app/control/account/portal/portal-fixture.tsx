import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import type { OwnerChangeRequestView } from "@/app/_lib/change-requests/store";
import { CHANGE_REQUEST_ALLOWANCE } from "@/app/_lib/change-requests/allowance";
import type { OwnerPublishView } from "@/app/_lib/publish/review";
import { exportSiteSentence } from "@/app/_lib/accounts/notices";
import { ownerSiteStatusOf } from "@/app/_lib/status/model";
import { accountModel } from "../model";
import { statusPanel } from "../status-panel";
import { AccountView } from "../view";
import { ChangeRequestsSection } from "../change-requests";
import { DOMAIN_CSS, DomainSection } from "../domain";
import { PublishSection } from "../publish";
import { pagesApprovalOf } from "./site-standing";
import { portalOverview } from "./overview";
import { HelpSection, OverviewSection, PhotosSection, PortalShell, SiteCard, TabHeading } from "./portal-view";
import { PLAN_HEADING, REQUESTS_HEADING, SITE_HEADING } from "./copy";
import { PORTAL_TABS, type PortalTab } from "./tabs";

/**
 * Two invented TEST subscribers rendered through the portal's own components,
 * in the order `page.tsx` composes them, without a server or a store: the
 * internal-terms test, the Overview test and the Chromium viewport spec all
 * read these. Every business, address and request here is made up. Not
 * imported by any page. The live walk-through of the same two subscribers
 * under `next dev` is the fixture sign-in route (see the PR).
 */

export type FixtureKind = "pending" | "clear";

export const FIXTURE_NOW = new Date("2026-11-16T15:00:00.000Z");
const TZ = "America/Detroit";
const noop = async (): Promise<void> => {};

export const FIXTURE_SLUG: Readonly<Record<FixtureKind, string>> = { pending: "fixture-portal-pending", clear: "fixture-portal-clear" };
const ROOT = "customerready.app";

function subscriptionOf(kind: FixtureKind): SubscriptionRecord {
  return {
    ...emptySubscription(FIXTURE_SLUG[kind]),
    state: "active",
    ownerEmail: `test-${kind}-owner@example.invalid`,
    accountId: `acct_fixture_portal_${kind}`,
    claimedAt: "2026-11-01T15:00:00.000Z",
    tier: "growth",
    startedAt: "2026-11-02T15:00:00.000Z",
    billingAnchorDay: 2,
    currentPeriodEnd: "2026-12-02T15:00:00.000Z",
    publishedAt: "2026-11-02T15:00:00.000Z",
    activeSessionId: `cs_test_fixture_${kind}`,
    live: false,
    receipts: [{ key: `k-${kind}`, type: "checkout.completed", at: "2026-11-02T15:00:00.000Z", tier: "growth", priceUsd: 299, test: true, live: false }],
  } as SubscriptionRecord;
}

function changeViewOf(kind: FixtureKind): OwnerChangeRequestView {
  const base = { slug: FIXTURE_SLUG[kind], requestedBy: `acct_fixture_portal_${kind}`, statusChangedAt: null, createdAt: "2026-11-10T15:00:00.000Z", closedByEditId: null };
  const rows =
    kind === "pending"
      ? [
          { ...base, id: "11111111-1111-4111-8111-111111111111", summary: "Add Saturday hours to the contact page", pagePath: "/contact", detail: "Open 8 to noon on Saturdays.", status: "in_progress" as const, requestedAt: "2026-11-15T15:00:00.000Z", dueAt: "2026-11-18T15:00:00.000Z" },
          { ...base, id: "22222222-2222-4222-8222-222222222222", summary: "Change the hero photo to the crew shot", pagePath: "/", detail: null, status: "received" as const, requestedAt: "2026-11-13T15:00:00.000Z", dueAt: "2026-11-18T15:00:00.000Z" },
        ]
      : [{ ...base, id: "33333333-3333-4333-8333-333333333333", summary: "Fix the spelling of our street", pagePath: "/contact", detail: null, status: "done" as const, requestedAt: "2026-11-11T15:00:00.000Z", dueAt: null }];
  return { tier: "growth", allowance: CHANGE_REQUEST_ALLOWANCE.growth, used: rows.length, periodLabel: "2026-11", rows };
}

function publishViewOf(kind: FixtureKind): OwnerPublishView {
  if (kind === "clear") return { kind: "live", publishedAt: "2026-11-02T15:00:00.000Z" };
  const href = (path: string) => `https://${FIXTURE_SLUG.pending}.${ROOT}${path}?k=TESTTOKEN&view=publish`;
  return {
    kind: "review",
    pages: [
      { path: "/", title: "Roofer in Cobbanridge, GA", href: href("/") },
      { path: "/roof-repair", title: "Roof Repair in Cobbanridge, GA", href: href("/roof-repair") },
      { path: "/contact", title: "Contact Cobbanridge Roofing", href: href("/contact") },
    ],
    confirmedAt: null,
    hold: false,
  };
}

/** Everything a tab draws for one fixture, as the page composes it. */
export function portalFixtureBody(kind: FixtureKind, tab: PortalTab, logoSrc?: string): ReactElement {
  const subscription = subscriptionOf(kind);
  const change = changeViewOf(kind);
  const publishView = publishViewOf(kind);
  const domain = { kind: "unsupported" as const };
  const model = accountModel(subscription, null, FIXTURE_NOW, undefined, "off", TZ);
  const publicAddress = kind === "clear" ? `${FIXTURE_SLUG.clear}.${ROOT}` : null;
  const previewLink = `https://${FIXTURE_SLUG[kind]}.${ROOT}/?k=TESTTOKEN`;
  const reviewNeeded = publishView.kind === "review" && publishView.confirmedAt === null;
  const panel = statusPanel({
    subscription,
    displayState: model.displayState,
    stateLine: model.line,
    facts: "off",
    saleHeld: false,
    checkoutLive: false,
    domain,
    quoteFormLive: false,
    change,
    paymentConfirming: false,
    publicHost: publicAddress,
    reviewNeeded,
  });
  const ownerSite = ownerSiteStatusOf({ visibility: kind === "clear" ? "customer_live" : "private_draft" }, pagesApprovalOf(publishView), subscription.state, subscription.live);
  const overview = portalOverview({
    subscription,
    ownerSite,
    publicAddress,
    previewLink,
    facts: "off",
    reviewNeeded,
    addressNeeded: false,
    panel,
    change,
    cancelScheduled: false,
    timeZone: TZ,
  });
  const view = (
    <AccountView
      tab={tab}
      businessName="Cobbanridge Roofing"
      email={subscription.ownerEmail!}
      subscription={subscription}
      previewLink={previewLink}
      renewal={model.renewal}
      receiptRows={model.receiptRows}
      statusView={{ state: model.displayState, line: model.line, canceledSiteLine: null, exportProfile: null, exportSite: null }}
      cancelScheduledLine={null}
      query={{}}
      cancelAction={noop}
      chooseTierAction={noop}
      updateCardAction={noop}
      signOutAction={noop}
      timeZone={TZ}
      publicAddress={publicAddress}
      planTargets={[]}
      publish={<PublishSection view={publishView} action={noop} message={null} timeZone={TZ} now={FIXTURE_NOW} />}
      beforeCancel={
        <>
          <style>{DOMAIN_CSS}</style>
          <DomainSection view={domain} connectAction={noop} checkAction={noop} removeAction={noop} timeZone={TZ} />
        </>
      }
      changeRequests={tab === "requests" ? <ChangeRequestsSection view={change} submitAction={noop} /> : null}
    />
  );
  const body =
    tab === "overview" ? (
      <>
        {view}
        <OverviewSection overview={overview} nextStep={{ label: panel.next.label, href: panel.next.href ? "/account?tab=requests#change-requests-h" : null }} />
      </>
    ) : tab === "site" ? (
      <>
        <TabHeading id="site-h">{SITE_HEADING}</TabHeading>
        <SiteCard overview={overview} />
        {view}
      </>
    ) : tab === "requests" ? (
      <>
        <TabHeading id="requests-h">{REQUESTS_HEADING}</TabHeading>
        {view}
      </>
    ) : tab === "photos" ? (
      <>
        {view}
        <PhotosSection claimed />
      </>
    ) : tab === "plan" ? (
      <>
        <TabHeading id="plan-h">{PLAN_HEADING}</TabHeading>
        {view}
      </>
    ) : (
      <>
        {view}
        <HelpSection exportProfile={null} exportSite={exportSiteSentence({ kind: "none" })} canCancel />
      </>
    );
  return (
    <PortalShell businessName="Cobbanridge Roofing" email={subscription.ownerEmail!} active={tab} signOutAction={noop} {...(logoSrc ? { logoSrc } : {})}>
      {body}
    </PortalShell>
  );
}

export function portalFixtureOverview(kind: FixtureKind) {
  const subscription = subscriptionOf(kind);
  const change = changeViewOf(kind);
  const publishView = publishViewOf(kind);
  const model = accountModel(subscription, null, FIXTURE_NOW, undefined, "off", TZ);
  const publicAddress = kind === "clear" ? `${FIXTURE_SLUG.clear}.${ROOT}` : null;
  const reviewNeeded = publishView.kind === "review" && publishView.confirmedAt === null;
  const panel = statusPanel({
    subscription,
    displayState: model.displayState,
    stateLine: model.line,
    facts: "off",
    saleHeld: false,
    checkoutLive: false,
    domain: { kind: "unsupported" },
    quoteFormLive: false,
    change,
    paymentConfirming: false,
    publicHost: publicAddress,
    reviewNeeded,
  });
  return portalOverview({
    subscription,
    ownerSite: ownerSiteStatusOf({ visibility: kind === "clear" ? "customer_live" : "private_draft" }, pagesApprovalOf(publishView), subscription.state, subscription.live),
    publicAddress,
    previewLink: `https://${FIXTURE_SLUG[kind]}.${ROOT}/?k=TESTTOKEN`,
    facts: "off",
    reviewNeeded,
    addressNeeded: false,
    panel,
    change,
    cancelScheduled: false,
    timeZone: TZ,
  });
}

export function renderPortalDocument(kind: FixtureKind, tab: PortalTab, logoSrc?: string): string {
  const html = renderToStaticMarkup(<div className="np">{portalFixtureBody(kind, tab, logoSrc)}</div>);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Portal ${kind} ${tab}</title><style>${PRODUCT_SURFACE_CSS}</style></head><body>${html}</body></html>`;
}

export const ALL_TABS: readonly PortalTab[] = PORTAL_TABS.map((t) => t.id);
