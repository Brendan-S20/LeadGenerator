import { FunnelMark } from "@/app/_components/site-analytics";
import { START_FORM_LIVE } from "@/app/_lib/intake/flag";
import { heldMediaIds } from "@/app/_lib/takedown/holds";
import { PhotoHeldNote } from "./photo-held";
import { dayIn, offerBannerAvailable, siteOfferStore } from "@/app/_lib/site-offers/store";
import { offerTakedownNotice, takedownLedger } from "@/app/_lib/site-offers/takedown";
import { OFFER_CSS, offerDraft, offerMessage } from "./offer-banner";
import { saveOfferAction } from "./offer-actions";
import { OfferTakedownNote } from "./offer-takedown";
import type { ReactNode } from "react";
import { loadProspect, loadProspectVertical } from "@/app/_lib/sites/store";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { loadSubscription } from "@/app/_lib/billing/store";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { callablePhone } from "@/app/_lib/accounts/phone-gate";
import { canceledSiteLine, exportProfileSentence, exportSiteSentence } from "@/app/_lib/accounts/notices";
import { billingReadOf, lastBillLetGoOf, waitingBillOf, canceledSiteOf, profileManagerAccessOf, tenantDomainOf } from "@/app/_lib/accounts/tenant-state";
import { afterCancelBillLine, cancelFinePrint, scheduledCancelLine, type BillingRead, type BillRead } from "@/app/_lib/accounts/billing-lines";
import { mintPreviewToken } from "@/app/_lib/preview-token";
import { draftPending, loadFactsGate, type FactsGate } from "@/app/_lib/accounts/fact-confirm";
import {
  ACCOUNT_LINK_BUTTON,
  ACCOUNT_LINK_EMAIL_LABEL,
  ACCOUNT_NO_SITE_LEAD,
  ACCOUNT_NO_SITE_LINK,
  ACCOUNT_SIGNED_OUT_LINE,
  CLAIMED_FACTS_LINES,
  CLAIMED_FACTS_NO_PHONE_LINE,
  SIGNED_OUT_ERROR_LINES,
  PACK_HELD_LINE,
  accountLinkSentLine,
  parseRetryMinutes,
  tooManyRequestsLine,
} from "@/app/_lib/accounts/copy";
import { saleHoldOf, type SaleHold } from "@/app/_lib/billing/sale-hold";
import { ownerAddressView, ownerPackOf } from "@/app/_lib/accounts/owner-address";
import { ownerTownView } from "@/app/_lib/accounts/town-evidence";
import { defaultTownPhotoTables, townPhotoChoices } from "@/app/_lib/accounts/town-photo";
import { TownPagesSection } from "./town-pages";
import { townEvidenceAction } from "./town-actions";
import { saveOwnerAddressAction } from "./address-actions";
import { cancelAction, chooseTierAction, confirmFactsAction, reportFactsAction, signOutAction, shopAddonAction, updateCardAction } from "./actions";
import { requestAccountLinkAction } from "./sign-in-actions";
import { accountModel } from "./model";
import { PAYMENT_CONFIRMING_LINE, paymentConfirming } from "./confirming";
import { shownError } from "./nothing-charged";
import { type AccountDisplayState, type AccountStatusView } from "./status";
import { ACCOUNT_CSS, AccountView, errorMessage } from "./view";
import { ownerLeadCountVisible, ownerWeeklyCounts } from "@/app/_lib/leads/counts";
import { ownerControlsAvailable, ownerRequests } from "@/app/_lib/leads/owner";
import { LeadCountSection } from "./lead-counts";
import { LeadRequestsSection } from "./lead-requests";
import { ownerFilesByLead } from "@/app/_lib/shop/custom-order-owner";
import { deleteLeadAction, notRequestLeadAction } from "./lead-actions";
import { ownerChangeRequestView, CHANGE_REQUEST_LIMIT_MESSAGE, CHANGE_REQUEST_PAUSED_MESSAGE } from "@/app/_lib/change-requests/store";
import { CHANGE_REQUEST_SENT_MESSAGE, ChangeRequestsSection } from "./change-requests";
import { submitChangeRequestAction } from "./change-actions";
import { DOMAIN_CSS, DomainSection, domainMessage } from "./domain";
import { checkDomainAction, connectDomainAction, removeDomainAction } from "./domain-actions";
import { liveDomainOf, ownerDomainView } from "@/app/_lib/domains/owner";
import { defaultEligibilityDeps, leadFormState } from "@/app/_lib/leads/eligibility";
import { billingGateOf, checkoutTierSale, TIERS, tierSellable } from "@/lib/providers/billing";
import { embeddedGate } from "@/app/_lib/billing/embedded/gate";
import { shopAddonOffered } from "@/app/_lib/billing/plan-extras";
import { accountPlanTargets, planChangeControlsFor } from "@/app/_lib/billing/plan-change";
import { liveCheckoutWouldOpen } from "@/app/control/_components/landing-conditions";
import { statusPanel } from "./status-panel";
import { ownerPublishView, type OwnerPublishView } from "@/app/_lib/publish/review";
import { publishLine } from "@/app/_lib/publish/copy";
import { PublishSection } from "./publish";
import { approveListingAction, publishAction } from "./publish-actions";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import { ownerReviewView } from "@/app/_lib/review-requests/store";
import { REVIEW_CSS, ReviewRequestsSection, reviewMessage } from "./review-requests";
import { addReviewCustomerAction, cancelReviewReminderAction, removeReviewCustomerAction, uploadReviewCustomersAction } from "./review-request-actions";
import { ownerCommandView } from "@/app/_lib/command-service/calls";
import { CommandServiceSection, callMessage } from "./command-service";
import { bookCallAction, cancelCallAction, moveCallAction } from "./command-service-actions";
import { ownerDirectoryView } from "@/app/_lib/directory/owner";
import { DIRECTORY_LIVE } from "@/app/control/_components/launch-flags";
import { directoryStore } from "@/app/_lib/directory/wiring";
import { DirectorySection, directoryMessage } from "./directory";
import { directoryOptInAction, directoryWithdrawAction } from "./directory-actions";
import { ownerCallView } from "@/app/_lib/call-tracking/owner";
import { callTrackingAllows } from "@/app/_lib/call-tracking/gate";
import { parseCallFilter } from "@/app/_lib/call-tracking/log";
import { callTrackingStore } from "@/app/_lib/call-tracking/wiring";
import { CallTrackingSection, callTrackingMessage } from "./call-tracking";
import { callerIdAction, provisionNumberAction, recordingOffAction, recordingOnAction } from "./call-tracking-actions";
import { growthSmsAllows } from "@/app/_lib/growth-sms/gate";
import { ownerAlertsView } from "@/app/_lib/growth-sms/owner";
import { growthSmsDeps } from "@/app/_lib/growth-sms/wiring";
import { OwnerAlertsSection, ownerAlertsMessage } from "./owner-alerts";
import { alertsOffAction, alertsOnAction, growthNumberAction } from "./owner-alerts-actions";
import { smsAllows } from "@/app/_lib/sms/gate";
import { ownerSmsView } from "@/app/_lib/sms/owner";
import { smsStore } from "@/app/_lib/sms/wiring";
import { SmsSection, smsMessage } from "./sms";
import { smsReplyAction, smsTemplateAction, smsTemplateOffAction } from "./sms-actions";
import { ownerReplyView } from "@/app/_lib/review-replies/owner";
import { replyMessage } from "@/app/_lib/review-replies/copy";
import { ReviewRepliesSection } from "./review-replies";
import { LOCATIONS_LIVE } from "@/app/_lib/locations/flag";
import { locationsMessage, ownerLocationsView } from "@/app/_lib/locations/owner";
import { LOCATIONS_CSS, LocationsSection } from "./locations";
import { saveMainProfileAction, saveSecondLocationAction } from "./locations-actions";
import { approveReplyAction, saveReplyAction, skipReplyAction, turnOffRepliesAction, turnOnRepliesAction } from "./review-reply-actions";
import { gbpPlanAllows } from "@/app/_lib/gbp/plan";
import { ownerManagerView, ownerSecondManagerView, type OwnerManagerView } from "@/app/_lib/gbp/views";
import { appGbpStore, appManagerInviteEmail } from "@/app/_lib/gbp/wiring";
import { GbpManagerSection, gbpMessage } from "./gbp-manager";
import { gbpDisconnectAction, gbpInviteSentAction } from "./gbp-manager-actions";
import { ownerProfileSyncView } from "@/app/_lib/gbp/profile-panel";
import { appProfilePanelDeps } from "@/app/_lib/gbp/profile-panel-wiring";
import { GbpProfileSyncSection } from "./gbp-profile-sync";
import { gbpProfileApproveAction } from "./gbp-profile-sync-actions";
import { ownerControlsView } from "@/app/_lib/gbp/owner-controls";
import { appOwnerControlsDeps } from "@/app/_lib/gbp/owner-controls-wiring";
import { GbpChangesSection, GbpPermissionOnSection, GbpPermissionsSection } from "./gbp-controls";
import { appPermissionOnDeps, permissionOnView } from "@/app/_lib/gbp/permission-on";
import { gbpDriftDecideAction } from "./gbp-drift-actions";
import { gbpPermissionOffAction, gbpPermissionOnAction } from "./gbp-permission-actions";
import { refreshOnReturn } from "@/app/_lib/shop/connect";
import { ownerConnectView, type OwnerConnectView } from "@/app/_lib/shop/views";
import { appConnectProvider, appConnectStore } from "@/app/_lib/shop/wiring";
import { ShopConnectSection, shopMessage } from "./shop-connect";
import { connectStripeAction } from "./shop-actions";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { ShopCatalogLink } from "./shop-catalog-link";
import { ownerGalleryView } from "@/app/_lib/owner-gallery/store";
import { galleryPhotoTables } from "@/app/_lib/owner-gallery/serve";
import { GALLERY_CSS, OwnerGallerySection, galleryDraft, galleryMessage } from "./gallery";
import { addPairAction, captionPairAction, movePairAction, removePairAction } from "./gallery-actions";
import { tabFor, tabHref } from "./portal/tabs";
import { exportOfferedFor, pausedLineHeldBack, planStateLineFor, portalOverview } from "./portal/overview";
import { ownerSiteOf } from "./portal/site-standing";
import { publicSiteServes } from "@/app/_lib/sites/published-facts";
import { HelpSection, OverviewSection, PhotosSection, PortalShell, SiteCard, TabHeading } from "./portal/portal-view";
import { PLAN_HEADING, REQUESTS_HEADING, REQUESTS_NO_PLAN, SITE_HEADING } from "./portal/copy";

const TENANT_ROOT = process.env.TENANT_ROOT_DOMAIN ?? "customerready.app";

export { accountMetadata as generateMetadata } from "@/app/_lib/page-meta";

/** The verify route's `_unclaimed` codes, read as the code they qualify. */
function withoutUnclaimed(code: string | undefined): string | undefined {
  return code?.replace(/_unclaimed$/, "");
}

/**
 * The same codes for someone already signed in, whose page has no email box.
 * `cancel_unknown` is dropped once the page's own read shows the cancel date.
 */
function signedInError(code: string | undefined, cancelShown: boolean): string | undefined {
  if (code === "cancel_unknown" && cancelShown) return undefined;
  const base = withoutUnclaimed(code);
  if (base === "expired" || base === "used") return `${base}_signed_in`;
  if (base === "sign_in_failed" || base === "sign_in_failed_used") return "sign_in_failed_signed_in";
  return code;
}

/** Issue #898: the signed-out page's error line. It has the email box, so these codes point at it. */
function signedOutError(code: string | undefined) {
  if (code === undefined || !Object.hasOwn(SIGNED_OUT_ERROR_LINES, code)) return errorMessage(withoutUnclaimed(code));
  return (
    <p className="np-error" role="alert">
      {SIGNED_OUT_ERROR_LINES[code]}
    </p>
  );
}

/**
 * /account. The owner's site, subscription state, tier, next renewal
 * (synthetic), a cancel button, and receipts. Publish semantics are stated
 * honestly: a paid site stays at the private share-token link, noindex, and
 * the published panel says exactly that (INV-28 ruling 2026-09-27, sprint gg,
 * item 3), only when there is a link to point at. The panel names the public
 * address only once the site is live (ADR-0034); the review step sits under
 * the status card until then. No stronger claim than that appears anywhere
 * on this page.
 */
export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; link?: string; retry?: string; canceled?: string; facts?: string; change?: string; domain?: string; checkout_session?: string; publish?: string; plan?: string; offer?: string; offer_why?: string; o_text?: string; o_price?: string; o_terms?: string; o_start?: string; o_end?: string; gallery?: string; gallery_why?: string; g_caption?: string; g_before?: string; g_after?: string; reviews?: string; r_added?: string; r_dup?: string; r_lines?: string; call?: string; directory?: string; calls?: string; c_from?: string; c_to?: string; c_source?: string; alerts?: string; gbp?: string; gbp_location?: string; gbp_sync?: string; gbp_item?: string; gbp_q?: string; gbp_off?: string; gbp_on?: string; replies?: string; texts?: string; shop?: string; address?: string; tab?: string; locations?: string }>;
}) {
  const q = await searchParams;
  const session = await currentSession();

  if (!session) {
    return (
      <main className="account np-container-narrow">
        <style>{ACCOUNT_CSS}</style>
        <p className="np-eyebrow">CustomerReady</p>
        <h1 className="np-h1">Not signed in</h1>
        <p className="np-body">{ACCOUNT_SIGNED_OUT_LINE}</p>
        {signedOutError(await shownError(q.error, null, null))}
        {q.link === "sent" ? (
          <p className="np-body confirm" role="status">
            {accountLinkSentLine()}
          </p>
        ) : null}
        {q.link === "wait" ? (
          <p className="np-error" role="alert">
            {tooManyRequestsLine(parseRetryMinutes(q.retry))}
          </p>
        ) : null}
        <form className="np-card account-link-form" action={requestAccountLinkAction}>
          <div className="np-field">
            <label htmlFor="email">{ACCOUNT_LINK_EMAIL_LABEL}</label>
            <input id="email" name="email" type="email" autoComplete="email" required placeholder="you@yourbusiness.com" className="np-input" />
          </div>
          <button type="submit" className="np-btn np-btn-primary np-btn-block">
            {ACCOUNT_LINK_BUTTON}
          </button>
        </form>
        {START_FORM_LIVE ? (
          <p className="np-body account-no-site">
            {ACCOUNT_NO_SITE_LEAD} <a href="/start">{ACCOUNT_NO_SITE_LINK}</a>
          </p>
        ) : null}
      </main>
    );
  }

  const prospect = await loadProspect(session.slug);
  const subscription = await loadSubscription(session.slug);
  const embeddedOpen = embeddedGate(session.slug).open;
  const businessName = prospect?.facts.displayName ?? session.slug;
  // Every date and time on this page reads in the business's own zone, from
  // its state; Eastern when the facts name none (ADR-0033).
  const timeZone = ownerTimeZone(prospect?.facts.region);
  const previewToken = await safePreviewToken(session.slug);
  const previewLink = previewToken ? `https://${session.slug}.${TENANT_ROOT}/?k=${previewToken}` : null;
  // One provider read (`subscriptions.inspect`) for an active or past-due
  // plan: the pause (an operator pause, slice 6d, active only), the live
  // renewal line's next charge, and the past-due retry date. A failed read is
  // "unknown": the page then claims neither paused nor active, shows no
  // renewal date, and the past-due line takes its read-failed branch.
  const paying = subscription.state === "active" || subscription.state === "past_due";
  const [read, bill]: [BillingRead | null, BillRead] = paying
    ? await Promise.all([billingReadOf(session.slug), waitingBillOf(session.slug)])
    : [null, { kind: "none" }];
  // L10-kk2: the confirm step, only where a plan can be chosen. `off`, with no
  // read, while FACT_CONFIRM_STEP_ENABLED is false. Read before the model, so
  // the claimed line follows it (KK6-F2).
  const choosable = subscription.state === "claimed" || subscription.state === "canceled";
  // PB1 / PB1a: where a plan could be chosen, the sale hold first. A held
  // tenant's page shows one line in place of the claimed line and the plans,
  // and the confirm step is not read or shown (the hold wins, flag on or off).
  const saleHold: SaleHold | null = choosable ? await saleHoldOf(session.slug) : null;
  const heldLine = saleHold?.held ? heldLineOf(saleHold) : null;
  // ADR-0041: on an active or past-due plan the step is read too, and kept
  // only when an operator updated the facts and a draft waits for the owner.
  const paidGate: FactsGate =
    subscription.state === "active" || subscription.state === "past_due" ? await loadFactsGate(session.slug) : { kind: "off" };
  const factsGate: FactsGate =
    choosable && heldLine === null ? await loadFactsGate(session.slug) : draftPending(paidGate) ? paidGate : { kind: "off" };
  // Issue #54: where a plan could be chosen, or the site could publish, the phone first.
  const phoneMissing = callablePhone(prospect?.facts) === null;
  const billLetGo = subscription.state === "canceled" && (await lastBillLetGoOf(session.slug));
  const model = accountModel(subscription, read, new Date(), undefined, factsGate.kind, timeZone, billLetGo);
  // Issue #52: a cancel the owner scheduled, read from the same provider read.
  const cancelScheduledLine = scheduledCancelLine(read, new Date(), timeZone);
  const canceledBill = cancelScheduledLine === null ? null : afterCancelBillLine(bill);
  const baseView = await statusViewFor(session.slug, model.displayState, model.line, timeZone);
  // Back from Stripe's success page before the webhook landed: one Stripe
  // read of that session (paid, ours) shows the confirming line in place of
  // the state line and hides every Choose button. It activates nothing.
  const confirming = await paymentConfirming(session.slug, q.checkout_session, subscription);
  const statusView: AccountStatusView = confirming
    ? { ...baseView, line: PAYMENT_CONFIRMING_LINE }
    : heldLine !== null && baseView.state === "claimed"
      ? { ...baseView, line: heldLine }
      : phoneMissing && baseView.state === "claimed" && baseView.line === CLAIMED_FACTS_LINES.needs_confirmation
        ? { ...baseView, line: CLAIMED_FACTS_NO_PHONE_LINE }
        : baseView;
  // ADR-0028 decision 8 and INV-27: the weekly quote-request count and the
  // owner's own requests, only with the lead switch on (LL2-S1 included) and
  // a published site. With the switch off nothing is read. Weeks are cut on
  // Monday 00:00 in the business's own zone (LC-K2 as amended, issue #35).
  const leadsVisible = ownerLeadCountVisible(subscription);
  const leadWeeks = leadsVisible
    ? await ownerWeeklyCounts(session.slug, { publishedAt: subscription.publishedAt, now: new Date(), timeZone }).catch(() => null)
    : null;
  const leadRows = leadsVisible ? await ownerRequests(session.slug).catch(() => null) : null;
  // Issue #178: custom order artwork, listed under its request (null while 0063 is unapplied: no links).
  const leadFiles = leadRows !== null ? await ownerFilesByLead(session.slug).catch(() => null) : null;
  const notRequestControl = leadsVisible && ownerControlsAvailable() && leadRows !== null;
  // ADR-0060: the store add-on on a running plan. With SHOP_ENABLED off the provider is never asked.
  const addonSession = shopEnabled() && !embeddedOpen && subscription.state === "active" ? subscription.activeSessionId : null;
  const addonOn = addonSession ? await planChangeControlsFor(addonSession)?.shopAddonState({ sessionId: addonSession }).catch(() => null) : null;
  const shopAddonControl =
    typeof addonOn === "boolean" && (addonOn || shopAddonOffered(process.env)) ? { on: addonOn, requestedAt: new Date().toISOString(), action: shopAddonAction } : undefined;
  const changeView = await ownerChangeRequestView(session.slug, subscription).catch(() => null);
  // Issue #172: the offer banner (#67) is not drawn in the portal: the public
  // pricing says it is in no plan today, and the portal shows only what the plan
  // has now. Nothing of it is read. The before and after gallery (#66) is in
  // Growth and Command since PR #234, so it is read below and drawn on Photos.
  // Issue #66: the pack decides whether the plan cards carry the before and after pair line (null: unknown, line shown).
  const packId = await loadProspectVertical(session.slug)
    .then((vertical) => (isPackId(vertical) ? vertical : null))
    .catch(() => null);
  // Issue #487: the approved photos an owner may pick for a town page. None on a failed read.
  const townView = ownerTownView(prospect?.facts, subscription, await ownerPackOf(session.slug).catch(() => null));
  const townPhotos =
    townView.kind === "shown" ? await heldMediaIds(session.slug).then((held) => townPhotoChoices(session.slug, defaultTownPhotoTables(), held)).catch(() => []) : [];
  // Issue #66: the before and after gallery, Growth and Command, for a pack that asks for job pairs (its own gates, in `ownerGalleryView`).
  const galleryView = await ownerGalleryView(session.slug, subscription, packId, galleryPhotoTables(), undefined, prospect?.facts).catch(() => null);
  // Issue #227: the owner address step, where a state license rule needs a street none is on record for.
  const ownerAddress = ownerAddressView(prospect?.facts, packId ?? (await ownerPackOf(session.slug).catch(() => null)));
  // Issue #65: review request emails, Growth and Command, behind REVIEW_REQUESTS_ENABLED (false: nothing renders).
  const reviewView = await ownerReviewView(session.slug, subscription).catch(() => null);
  // Issue #69: drafted replies to Google reviews, Command only, behind REVIEW_REPLIES_LIVE (false: nothing renders, nothing is read).
  const replyView = await ownerReplyView(session.slug, subscription).catch(() => null);
  // Issue #71: a second location, Command only, hidden while LOCATIONS_LIVE is false; reads nothing then.
  const locationsView = LOCATIONS_LIVE ? await ownerLocationsView(session.slug, subscription, prospect?.facts).catch(() => null) : null;
  // Issue #70: the named contact and the quarterly call, Command only, behind commandServiceOn (COMMAND_SERVICE_ENABLED and CONTACT_INBOX_LIVE; nothing renders until both are on).
  const commandView = await ownerCommandView(session.slug, subscription).catch(() => null);
  // Issue #125: hidden while DIRECTORY_LIVE is false; reads nothing then.
  const directoryView = DIRECTORY_LIVE
    ? await ownerDirectoryView(
        session.slug,
        { businessName, vertical: await loadProspectVertical(session.slug).catch(() => null) },
        { store: directoryStore() },
      ).catch(() => null)
    : null;
  // Issue #11: call tracking, Command only, hidden while CALL_TRACKING_LIVE is false; reads nothing then.
  const callView = callTrackingAllows(subscription)
    ? await ownerCallView(
        session.slug,
        subscription,
        { businessName, phone: prospect?.facts.phone ?? null, timeZone },
        parseCallFilter({ from: q.c_from, to: q.c_to, source: q.c_source }),
        { store: callTrackingStore() },
      ).catch(() => null)
    : null;
  // Issue #68: text alerts, Growth and Command, hidden while GROWTH_SMS_ALERTS_LIVE is false; reads nothing then.
  const alertsView = growthSmsAllows(subscription)
    ? await ownerAlertsView(session.slug, subscription, { businessName, phone: prospect?.facts.phone ?? null }, { ...growthSmsDeps(), numbers: callTrackingStore() }).catch(() => null)
    : null;
  // Issue #12 / #68: texting, Growth and Command, hidden while SMS_TEXT_BACK_LIVE is false; reads nothing then.
  const smsView = smsAllows(subscription)
    ? await ownerSmsView({ slug: session.slug, subscription, businessName, timeZone }, { sms: smsStore(), calls: callTrackingStore(), live: true }).catch(() => null)
    : null;
  // Finding 4 on PR #147, the manager model: hidden while GBP_ENABLED is false; reads nothing then.
  const gbpView = await ownerManagerView(session.slug, { store: appGbpStore(), inviteEmail: appManagerInviteEmail(), connectAllowed: gbpPlanAllows(subscription) }).catch(
    (): OwnerManagerView => ({ kind: "unavailable" }),
  );
  // Issue #474: location 2's own invitation. Offered only once location 2 is saved (so never while LOCATIONS_LIVE is false).
  const offerSecond = locationsView?.kind === "command" && locationsView.locations.some((l) => l.position === 2);
  const gbpSecondView = await ownerSecondManagerView(session.slug, { store: appGbpStore(), inviteEmail: appManagerInviteEmail(), connectAllowed: gbpPlanAllows(subscription) }, offerSecond).catch(() => null);
  // Issue #64, slice 64-A: the proposed profile changes, location 1. Hidden while GBP_ENABLED is false; reads nothing then.
  const gbpSyncView = await ownerProfileSyncView(session.slug, appProfilePanelDeps(), q.gbp_sync === "moved", q.gbp_sync === "checking").catch(() => null);
  // Issue #64: open change questions and the per-permission off switches. While GBP_ENABLED is false, only what is on, to turn it off.
  const gbpControls = await ownerControlsView(session.slug, appOwnerControlsDeps(), q.gbp_q === "saved" ? q.gbp_item : undefined, q.gbp_q === "checking" ? q.gbp_item : undefined).catch(() => null);
  // Issue #64: permissions that are off, to be agreed to again. Null while GBP_ENABLED is false; reads nothing then.
  const gbpTurnOn = await permissionOnView(session.slug, appPermissionOnDeps(appGbpStore())).catch(() => null);
  // Issue #174: Stripe Connect, hidden while SHOP_ENABLED is off; reads nothing then.
  // Back from Stripe, read the account once so the status is current before the webhook lands.
  if (q.shop === "returned") await refreshOnReturn(session.slug, { store: appConnectStore(), provider: appConnectProvider() }).catch(() => "skipped");
  const shopView = await ownerConnectView(session.slug, { store: appConnectStore() }).catch((): OwnerConnectView => ({ kind: "unavailable" }));
  const domainView = await ownerDomainView(session.slug, subscription).catch(() => ({ kind: "unsupported" as const }));
  // The quote form row asks the real eligibility check (ADR-0028 decision 2)
  // for the surface the site is served on. The middleware marks every tenant
  // request `preview` today (pinned by `src/app/_lib/leads/inert-today.test.ts`),
  // so this answers inert, and with the switch off it reads nothing. The day
  // public serving ships, this surface changes with it.
  const quoteForm = await leadFormState(session.slug, defaultEligibilityDeps("preview")).catch(() => null);
  // ADR-0034: the review step and the live address. The step shows only on
  // an active, unpaused plan; a paused or unreadable plan cannot publish.
  const publishRead = await ownerPublishView(session.slug, subscription, { root: TENANT_ROOT, token: previewToken }).catch(
    (): OwnerPublishView => ({ kind: "unavailable" }),
  );
  // A live site whose served version the host cannot serve right now (a fact
  // change saved over a version stored before #520) is not called public.
  const servesNow = publishRead.kind === "live" ? await publicSiteServes(session.slug).catch(() => false) : true;
  const shownRead: OwnerPublishView = publishRead.kind === "live" && !servesNow ? { kind: "unavailable" } : publishRead;
  const publishView: OwnerPublishView = publishRead.kind === "live" || model.displayState === "active" ? shownRead : { kind: "hidden" };
  // A custom domain is the public address only once it serves with SSL (ADR-0035).
  const liveDomain = liveDomainOf(domainView);
  const publicAddress = publishView.kind === "live" ? (liveDomain ?? `${session.slug}.${TENANT_ROOT}`) : null;
  // The "Your site" panel, from the reads above and nothing else.
  const panel = statusPanel({
    subscription,
    displayState: model.displayState,
    stateLine: model.line,
    facts: factsGate.kind,
    saleHeld: saleHold?.held === true,
    checkoutLive: liveCheckoutWouldOpen(billingGateOf(process.env)),
    domain: domainView,
    quoteFormLive: quoteForm?.live === true,
    change: changeView,
    paymentConfirming: confirming,
    publicHost: publicAddress,
    reviewNeeded: publishView.kind === "review" && publishView.confirmedAt === null,
    publishHeld: publishView.kind === "held",
  });

  // Issue #172: the portal. One tab draws at a time; a code from an action
  // lands on the tab that draws its line (`tabFor`).
  const tab = tabFor(q);
  const ownerSite = await ownerSiteOf(session.slug, subscription, publishView, undefined, servesNow).catch(() => "private_preview" as const);
  const reviewNeeded = publishView.kind === "review" && publishView.confirmedAt === null;
  // Issue #255 item 2: a paused plan whose site is still live (take-down failed) shows no paused line until the retry lands.
  const shownStatusView: AccountStatusView = pausedLineHeldBack(model.displayState, ownerSite) ? { ...statusView, line: null } : statusView;
  // Paid or previously paid: the only owners the export lines speak to (Product GATE on PR #247; wider is Brendan's legal call).
  const paidEver = exportOfferedFor(subscription);
  const overview = portalOverview({
    subscription,
    ownerSite,
    publicAddress,
    previewLink,
    facts: factsGate.kind,
    reviewNeeded,
    addressNeeded: ownerAddress.kind === "needed",
    panel,
    change: changeView,
    cancelScheduled: cancelScheduledLine !== null,
    cancelScheduledLine: canceledBill === null ? cancelScheduledLine : `${cancelScheduledLine} ${canceledBill}`,
    // Paused, past due and canceled: the same line Plan & domain shows (paused joined with #251).
    planStateLine: planStateLineFor(model.displayState, shownStatusView.line),
    held: publishView.kind === "held" ? publishView.reason : null,
    paused: model.displayState === "paused",
    exportOffered: paidEver,
    timeZone,
  });
  const onPlan = paying;
  const cancelLine = cancelFinePrint(bill, model.displayState === "paused" || publishView.kind === "held", new Date(), timeZone);

  const view = (
    <AccountView
      tab={tab}
      businessName={businessName}
      email={session.email}
      subscription={subscription}
      previewLink={previewLink}
      renewal={model.renewal}
      receiptRows={model.receiptRows}
      statusView={shownStatusView}
      cancelScheduledLine={cancelScheduledLine}
      canceledBillLine={canceledBill}
      cancelLine={cancelLine}
      query={{ ...q, error: signedInError(await shownError(q.error, session.slug, subscription), cancelScheduledLine !== null) }}
      cancelAction={cancelAction}
      chooseTierAction={chooseTierAction}
      updateCardAction={updateCardAction}
      signOutAction={signOutAction}
      factsGate={factsGate}
      liveSiteUp={publishRead.kind === "live" && servesNow}
      heldLine={heldLine}
      phoneMissing={choosable && phoneMissing}
      paymentConfirming={confirming}
      confirmFactsAction={confirmFactsAction}
      reportFactsAction={reportFactsAction}
      ownerAddress={{ view: ownerAddress, action: saveOwnerAddressAction, notice: q.address }}
      townPages={
        <TownPagesSection view={townView} action={townEvidenceAction} photos={townPhotos} />
      }
      timeZone={timeZone}
      publicAddress={publicAddress}
      tierSale={checkoutTierSale(process.env)}
      packId={packId}
      shopAddonOffered={shopAddonOffered(process.env)}
      // A paused plan cannot move (the provider refuses it too), so its section does not render.
      // ADR-0067: off everywhere but the gated test tenant outside production.
      // Gate open, plan changes live on /account/billing, so the old targets are never passed.
      embeddedBilling={embeddedOpen}
      embeddedPayTiers={TIERS.filter((t) => tierSellable(t.id, checkoutTierSale(process.env)))}
      planTargets={accountPlanTargets(subscription, model.displayState === "active", embeddedOpen)}
      shopAddon={shopAddonControl}
      publish={<PublishSection view={publishView} action={publishAction} listingAction={approveListingAction} message={publishLine(q.publish)} timeZone={timeZone} />}
      publicSiteHeld={publishView.kind === "held"}
      leadCounts={
        <>
          <LeadCountSection weeks={leadWeeks} notRequestControl={notRequestControl} />
          <LeadRequestsSection rows={leadRows} files={leadFiles} deleteAction={deleteLeadAction} notRequestAction={notRequestLeadAction} timeZone={timeZone} />
        </>
      }
      beforeCancel={
        <>
          <style>{DOMAIN_CSS}</style>
          <DomainSection
            view={domainView}
            connectAction={connectDomainAction}
            checkAction={checkDomainAction}
            removeAction={removeDomainAction}
            message={domainMessage(q.domain)}
            timeZone={timeZone}
          />
        </>
      }
      changeRequests={
        tab === "requests" ? (
          <>
            <ChangeRequestsSection
              view={changeView}
              submitAction={submitChangeRequestAction}
              message={changeRequestMessage(q.change)}
              paused={model.displayState === "paused"}
              timeZone={timeZone}
            />
            {changeView === null ? <p className="np-body">{REQUESTS_NO_PLAN}</p> : null}
            <CallTrackingSection
              view={callView}
              timeZone={timeZone}
              provisionAction={provisionNumberAction}
              callerIdAction={callerIdAction}
              recordingOnAction={recordingOnAction}
              recordingOffAction={recordingOffAction}
              message={callTrackingMessage(q.calls)}
            />
            <OwnerAlertsSection
              view={alertsView}
              timeZone={timeZone}
              onAction={alertsOnAction}
              offAction={alertsOffAction}
              numberAction={growthNumberAction}
              message={ownerAlertsMessage(q.alerts)}
            />
            <SmsSection
              view={smsView}
              timeZone={timeZone}
              replyAction={smsReplyAction}
              templateAction={smsTemplateAction}
              templateOffAction={smsTemplateOffAction}
              message={smsMessage(q.texts)}
            />
          </>
        ) : tab === "site" ? (
          <>
            {reviewView && reviewView.kind !== "hidden" ? <style>{REVIEW_CSS}</style> : null}
            <ReviewRequestsSection
              view={reviewView}
              addAction={addReviewCustomerAction}
              uploadAction={uploadReviewCustomersAction}
              removeAction={removeReviewCustomerAction}
              cancelReminderAction={cancelReviewReminderAction}
              message={reviewMessage(q)}
              timeZone={timeZone}
            />
            {locationsView && locationsView.kind !== "hidden" ? <style>{LOCATIONS_CSS}</style> : null}
            <LocationsSection
              view={locationsView}
              saveSecondAction={saveSecondLocationAction}
              saveMainProfileAction={saveMainProfileAction}
              message={locationsMessage(q.locations)}
            />
            <ReviewRepliesSection
              view={replyView}
              saveAction={saveReplyAction}
              approveAction={approveReplyAction}
              skipAction={skipReplyAction}
              turnOnAction={turnOnRepliesAction}
              turnOffAction={turnOffRepliesAction}
              message={replyMessage(q.replies)}
              timeZone={timeZone}
            />
            <DirectorySection
              view={directoryView}
              optInAction={directoryOptInAction}
              withdrawAction={directoryWithdrawAction}
              message={directoryMessage(q.directory)}
            />
            <GbpManagerSection view={gbpView} sentAction={gbpInviteSentAction} removeAction={gbpDisconnectAction} message={q.gbp_location === "2" ? undefined : gbpMessage(q.gbp)} />
            <GbpManagerSection location={2} view={gbpSecondView} sentAction={gbpInviteSentAction} removeAction={gbpDisconnectAction} message={q.gbp_location === "2" ? gbpMessage(q.gbp) : undefined} />
            <GbpProfileSyncSection view={gbpSyncView} approveAction={gbpProfileApproveAction} />
            <GbpChangesSection view={gbpControls} answerAction={gbpDriftDecideAction} answer={q.gbp_q} />
            <GbpPermissionsSection view={gbpControls} offAction={gbpPermissionOffAction} off={q.gbp_off} />
            <GbpPermissionOnSection view={gbpTurnOn} onAction={gbpPermissionOnAction} on={q.gbp_on} />
            <ShopConnectSection view={shopView} connectAction={connectStripeAction} message={shopMessage(q.shop)} />
            {/* Issue #175: the product editor, hidden while SHOP_ENABLED is off. */}
            <ShopCatalogLink enabled={shopEnabled()} />
          </>
        ) : null
      }
    />
  );

  // Issue #257: a photo held behind the placeholder shows a line on My site and Photos.
  const photoHeld = tab === "site" || tab === "photos" ? (await heldMediaIds(session.slug)).size > 0 : false;
  // Issue #211 (Terms §5): after ops takes the owner's offer down, My site says so, with the form for a corrected one.
  // Read for this tenant only; nothing of the offer is drawn otherwise (#172).
  const takedown = tab === "site" ? await offerTakedownNotice(session.slug, { ledger: takedownLedger(), store: siteOfferStore() }) : null;

  let body: ReactNode;
  if (tab === "overview") {
    body = (
      <>
        {view}
        <OverviewSection overview={overview} nextStep={portalNextStep(panel.next)} />
      </>
    );
  } else if (tab === "site") {
    body = (
      <>
        <TabHeading id="site-h">{SITE_HEADING}</TabHeading>
        <PhotoHeldNote held={photoHeld} />
        {takedown ? <style>{OFFER_CSS}</style> : null}
        <OfferTakedownNote
          notice={takedown}
          day={takedown ? dayIn(timeZone, new Date(takedown.at)) : ""}
          canPost={offerBannerAvailable(subscription)}
          today={dayIn(timeZone, new Date())}
          saveAction={saveOfferAction}
          message={offerMessage(q.offer, q.offer_why)}
          draft={offerDraft(q)}
        />
        <SiteCard overview={overview} />
        {view}
      </>
    );
  } else if (tab === "requests") {
    body = (
      <>
        <TabHeading id="requests-h">{REQUESTS_HEADING}</TabHeading>
        {view}
      </>
    );
  } else if (tab === "photos") {
    body = (
      <>
        <PhotoHeldNote held={photoHeld} />
        {view}
        <PhotosSection
          claimed={subscription.state === "claimed" || onPlan}
          gallery={
            <>
              <style>{GALLERY_CSS}</style>
              <OwnerGallerySection
                view={galleryView}
                addAction={addPairAction}
                captionAction={captionPairAction}
                moveAction={movePairAction}
                removeAction={removePairAction}
                message={galleryMessage(q.gallery, q.gallery_why)}
                draft={galleryDraft(q)}
              />
            </>
          }
        />
      </>
    );
  } else if (tab === "plan") {
    body = (
      <>
        <TabHeading id="plan-h">{PLAN_HEADING}</TabHeading>
        {view}
      </>
    );
  } else {
    // Help: the export sentences are the approved INV-26 pair, chosen from this tenant's own records.
    const [managerAccess, domain] = await Promise.all([
      profileManagerAccessOf(session.slug).catch(() => false),
      tenantDomainOf(session.slug).catch(() => ({ kind: "none" as const })),
    ]);
    body = (
      <>
        {view}
        <HelpSection
          exportProfile={paidEver ? exportProfileSentence(managerAccess) : null}
          exportSite={paidEver ? exportSiteSentence(domain) : null}
          canCancel={onPlan && cancelScheduledLine === null}
          cancelScheduledLine={cancelScheduledLine}
          canceledBillLine={canceledBill}
          paused={model.displayState === "paused" || publishView.kind === "held"}
          cancelLine={cancelLine}
          extra={
            <CommandServiceSection
              view={commandView}
              timeZone={timeZone}
              bookAction={bookCallAction}
              moveAction={moveCallAction}
              cancelAction={cancelCallAction}
              message={callMessage(q.call)}
            />
          }
        />
      </>
    );
  }

  // Funnel events (src/app/_lib/analytics/funnel.ts): the confirm step shown,
  // and the redirect a successful confirm lands on. Once per tab per facts version.
  const factsDone = q.facts === "confirmed" || q.facts === "published" || q.facts === "publish_waiting";
  const factsKey = factsGate.kind === "needs_confirmation" || factsGate.kind === "confirmed" ? factsGate.factsVersion : "none";
  return (
    <PortalShell businessName={businessName} email={session.email} active={tab} signOutAction={signOutAction}>
      {body}
      {factsGate.kind === "needs_confirmation" ? <FunnelMark event="fact_confirm_view" once={factsKey} /> : null}
      {factsDone ? <FunnelMark event="fact_confirmed" once={factsKey} /> : null}
    </PortalShell>
  );
}

/** The panel's next step, pointed at the tab that draws its section. */
function portalNextStep(next: { key: string; label: string; href: string | null }): { label: string; href: string | null } {
  if (next.href === null) return next;
  const anchor = next.href.replace(/^#/, "");
  const tabOf: Record<string, Parameters<typeof tabHref>[0]> = {
    "facts-heading": "site",
    "publish-h": "site",
    plans: "plan",
    "update-card": "plan",
    "domain-h": "plan",
    "change-requests-h": "requests",
  };
  const t = tabOf[anchor];
  return t ? { label: next.label, href: tabHref(t, anchor) } : next;
}

const isPackId = (v: string | null): v is PackId => v !== null && (PACK_IDS as readonly string[]).includes(v);

function changeRequestMessage(value: string | undefined): string | undefined {
  if (value === "limit") return CHANGE_REQUEST_LIMIT_MESSAGE;
  if (value === "paused") return CHANGE_REQUEST_PAUSED_MESSAGE;
  if (value === "unavailable") return "Change requests are available after purchase.";
  if (value === "sent") return CHANGE_REQUEST_SENT_MESSAGE;
  return undefined;
}

/**
 * What the status card says for this tenant. The canceled branch reads the
 * tenant's own records: the site line from what the platform does to a
 * canceled site, the profile sentence only with manager access, and the site
 * sentence from the domain record (INV-26 ruling 2026-09-27).
 */
async function statusViewFor(slug: string, state: AccountDisplayState, line: string | null, timeZone: string): Promise<AccountStatusView> {
  if (state !== "canceled") return { state, line, canceledSiteLine: null, exportProfile: null, exportSite: null };
  const [site, managerAccess, domain] = await Promise.all([canceledSiteOf(slug), profileManagerAccessOf(slug), tenantDomainOf(slug)]);
  return {
    state,
    line,
    canceledSiteLine: canceledSiteLine(site, new Date(), timeZone),
    exportProfile: exportProfileSentence(managerAccess),
    exportSite: exportSiteSentence(domain),
  };
}

/** PB1a: the held line only for the kind of business; any other hold reason gets the approved F2 unavailable line. */
function heldLineOf(hold: Extract<SaleHold, { held: true }>): string {
  return hold.why === "pack_held" ? PACK_HELD_LINE : CLAIMED_FACTS_LINES.unavailable;
}

async function safePreviewToken(slug: string): Promise<string | null> {
  try {
    return await mintPreviewToken(slug);
  } catch {
    // PREVIEW_SHARE_SECRET unset in this environment. Not fatal to the
    // account page, just nothing to link to yet.
    return null;
  }
}
