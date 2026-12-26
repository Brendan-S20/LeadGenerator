import type { ReactNode } from "react";
import type { PackId } from "@/lib/industry/packs";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { shopAddonPriceLine, tierById, type Tier, type TierSale } from "@/lib/providers/billing";
import { PLAN_EXTRAS_COPY } from "@/app/_lib/billing/copy";
import { SHOP_ADDON_FIELD, SHOP_ADDON_FIELD_VALUE } from "@/app/_lib/billing/plan-extras";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { ReceiptRowView } from "@/app/_lib/accounts/billing-lines";
import { NO_PHONE_LINE } from "@/app/_lib/accounts/phone-copy";
import { SIGNED_IN_ERROR_LINES } from "@/app/_lib/accounts/copy";
import {
  ACCOUNT_PRIVATE_LINK_LINE,
  CANCEL_BUTTON_FINE_PRINT,
  CANCEL_BUTTON_FINE_PRINT_PAUSED,
  CANCEL_PENDING_CHARGES_LINE,
  cancelConfirmation,
  PORTAL_FAILED_LINE,
  UPDATE_CARD_BUTTON,
  UPDATE_CARD_LINE,
} from "@/app/_lib/accounts/copy";
import { disclosureFee, DISCLOSURE_GBP } from "@/app/_lib/billing/copy";
import {
  PLAN_CHANGE_DONE_LINE,
  PLAN_CHANGE_FAILED_LINE,
  PLAN_CHANGE_HEADING,
  PLAN_CHANGE_RULE_LINE,
  PLAN_CHANGE_PAYMENT_FAILED_LINE,
  PLAN_CHANGE_SECTION,
  planChangeLinkLabel,
} from "@/app/_lib/billing/plan-change-copy";
import { TierLadder } from "@/app/control/_components/tier-ladder";
import { contactInbox } from "@/app/control/_components/launch-flags";
import { FACTS_ERROR_LINES, FACTS_PLANS_WAIT_LINE } from "@/app/_lib/accounts/fact-confirm-copy";
import { checkoutAllowed, draftPending, type FactsGate } from "@/app/_lib/accounts/fact-confirm-gate";
import { FACT_CONFIRM_STEP_ENABLED } from "@/app/_lib/accounts/fact-confirm-flag";
import { publicAddressLine } from "@/app/_lib/publish/copy";
import { FactsStep, ownerAddressShows, type OwnerAddressStepProps } from "./facts-step";
import { AccountStatusLine, type AccountStatusView } from "./status";
import { CancelErrorLine } from "./cancel-error-line";
import { tabHref, type PortalTab } from "./portal/tabs";
import { WAITING_LABEL } from "./portal/overview";
import { PORTAL_PRIVATE_LINK_TEXT } from "./portal/copy";

/**
 * The account page's markup, a pure render of what `page.tsx` read: no
 * session, store, provider or request here, so a test and the screenshot run
 * render the exact page the customer gets for any state (paused included,
 * which needs a provider read the page does in `page.tsx`). The two server
 * actions are passed in, never imported, so this module has no server-only
 * dependency.
 */

type FormAction = (formData: FormData) => void | Promise<void>;

export interface AccountViewProps {
  readonly businessName: string;
  /** The signed-in session's own address. */
  readonly email: string;
  readonly subscription: SubscriptionRecord;
  readonly previewLink: string | null;
  /**
   * The renewal line, from `renewalLine` (`src/app/_lib/accounts/billing-lines.ts`):
   * the test line, the live "Next charge: {date}.", or null (paused, a failed
   * read, no charge scheduled, no live flag).
   */
  readonly renewal: string | null;
  /** The receipt rows that render, each chosen by its own receipt's flag (`receiptRows`). */
  readonly receiptRows: readonly ReceiptRowView[];
  readonly statusView: AccountStatusView;
  /**
   * Issue #52: the plan is set to cancel at the end of the paid period. The
   * approved `site_line.takedown_scheduled` line with the date; set, it
   * renders in the status card and no second cancel button renders.
   */
  readonly cancelScheduledLine?: string | null;
  /** `afterCancelBillLine`: the bill still to be charged once a cancel is scheduled, under that line. */
  readonly canceledBillLine?: string | null;
  /** `cancelFinePrint`: the line under the cancel button. Omitted, the line for no unpaid bill. */
  readonly cancelLine?: string;
  readonly query: { readonly error?: string; readonly canceled?: string; readonly facts?: string; readonly plan?: string };
  /** Issue #62: which tiers the plan buttons may choose (`checkoutTierSale`). Omitted, the available ones. */
  readonly tierSale?: TierSale;
  /** Issue #66: the business's pack, when known, so the plan cards leave out the pair line for a pack that takes no pairs. */
  readonly packId?: PackId | null;
  /** Issue #181: the Choose forms offer the $79 a month store add-on box (`shopAddonOffered`). Omitted, no box. */
  readonly shopAddonOffered?: boolean;
  /** Issue #62: the plans an active plan may move to (`planChangeTargets`). Empty or omitted, no section renders. */
  readonly planTargets?: readonly Tier[];
  /** ADR-0060: add or remove the store add-on on a running plan. Omitted (SHOP_ENABLED off), no section renders. */
  readonly shopAddon?: { readonly on: boolean; readonly requestedAt: string; readonly action: (formData: FormData) => void | Promise<void> };
  /**
   * Embedded billing entry links. Rendered only when the server passes true;
   * omitted or false, the account page is exactly as before. `page.tsx` reads
   * the server flag, never the browser.
   */
  readonly embeddedBilling?: boolean;
  /** With `embeddedBilling` on: the plans an unpaid account may pay for on the embedded pay page. */
  readonly embeddedPayTiers?: readonly Tier[];
  readonly cancelAction: FormAction;
  readonly chooseTierAction: FormAction;
  /** Past due only: opens the provider's card update page for the signed-in account's own subscription. */
  readonly updateCardAction: FormAction;
  /** Ends the session server side and clears the cookie. Omitted, no control renders. */
  readonly signOutAction?: FormAction;
  /**
   * The confirm step's state (L10-kk2). Omitted or `off` while
   * `FACT_CONFIRM_STEP_ENABLED` is false: the page renders exactly as it did
   * before the step existed. Otherwise the step renders above the plans, and
   * the plan buttons render only once the current facts are confirmed.
   */
  readonly factsGate?: FactsGate;
  /**
   * The public site is up and serving its published version. The draft
   * step's "Your live site has not changed" shows only then. Omitted reads true.
   */
  readonly liveSiteUp?: boolean;
  readonly confirmFactsAction?: FormAction;
  readonly reportFactsAction?: FormAction;
  /**
   * Issue #227: the owner address step (`ownerAddressView`), drawn at the top
   * of the facts step. Shown with or without the confirm gate, and under a
   * sale hold too (a hold for no site is the case the street unblocks).
   */
  readonly ownerAddress?: OwnerAddressStepProps;
  /** Issue #487: the town page step (`TownPagesSection`), on the site tab below the facts. */
  readonly townPages?: ReactNode;
  /**
   * PB1a: the sale hold's line (`PACK_HELD_LINE`, or the F2 unavailable line
   * for a hold that is not about the kind of business). Set, the confirm step
   * and every plan render nowhere, and the line renders once: as the claimed
   * status line (`page.tsx` puts it there), or in the plans' place under a
   * canceled plan's own line.
   */
  readonly heldLine?: string | null;
  /**
   * Issue #54: the tenant's confirmed facts have no phone a customer could
   * call. Set, the plans render without buttons under `NO_PHONE_LINE`, as
   * checkout and publish both refuse.
   */
  readonly phoneMissing?: boolean;
  /**
   * Back from Stripe's success page before the webhook landed (`paymentConfirming`
   * in `./confirming.ts`): `page.tsx` puts the confirming line in the status
   * card, and no confirm step and no plan render, so nothing can start a
   * second purchase.
   */
  readonly paymentConfirming?: boolean;
  /**
   * ADR-0028 decision 8: the weekly quote-request count, already rendered
   * (`LeadCountSection`), or nothing. `page.tsx` builds it only under
   * `ownerLeadCountVisible`, so with the switch off this is always empty.
   */
  readonly leadCounts?: ReactNode;
  /** After-purchase site change request form and status list. */
  readonly changeRequests?: ReactNode;
  /** The "Your site" panel (`StatusPanelSection`), already rendered, above every other section. */
  readonly statusPanel?: ReactNode;
  /** The business's own zone (`ownerTimeZone`, ADR-0033) for the confirm step's date. Eastern when absent. */
  readonly timeZone?: string;
  /**
   * ADR-0034: the site's public address (the verified custom domain, or
   * `<slug>.customerready.app`), only while the site is live. Set, the
   * published panel names it in place of the private link line. Null or
   * omitted, the panel is exactly as before.
   */
  readonly publicAddress?: string | null;
  /** The review step (`PublishSection`), already rendered, under the status card. */
  readonly publish?: ReactNode;
  /**
   * Issue #251: ops holds the public site offline (a hold, a take-down, or an
   * open take-down request) while the plan runs. The cancel line then says the
   * public site stays offline, as it does while paused. Omitted, false.
   */
  readonly publicSiteHeld?: boolean;
  /**
   * Issue #172: the subscriber portal tab this render is for. Set, the view
   * draws only that tab's sections, with no header and no `<main>` of its own
   * (the portal shell draws both), and no "Your site" panel (Overview answers
   * it). Omitted, every section in one page, exactly as before the portal.
   */
  readonly tab?: PortalTab;
  /** Plan & domain only: sections drawn after the plan controls and before cancel (the domain). */
  readonly beforeCancel?: ReactNode;
}

export function AccountView({
  businessName,
  email,
  subscription,
  previewLink,
  renewal,
  receiptRows,
  statusView,
  cancelScheduledLine,
  canceledBillLine,
  cancelLine,
  query,
  cancelAction,
  chooseTierAction,
  updateCardAction,
  signOutAction,
  factsGate,
  liveSiteUp,
  confirmFactsAction,
  reportFactsAction,
  ownerAddress,
  townPages,
  heldLine,
  phoneMissing,
  paymentConfirming,
  leadCounts,
  changeRequests,
  statusPanel,
  timeZone,
  publicAddress,
  publish,
  publicSiteHeld = false,
  tab,
  beforeCancel,
  tierSale,
  packId,
  shopAddonOffered,
  planTargets,
  shopAddon,
  embeddedBilling = false,
  embeddedPayTiers,
}: AccountViewProps) {
  const choosable = (subscription.state === "claimed" || subscription.state === "canceled") && paymentConfirming !== true;
  const held = choosable && typeof heldLine === "string" ? heldLine : null;
  // ADR-0041: on an active or past-due plan the step shows only for a paid
  // owner's updated facts with a draft waiting (`page.tsx` passes `off` otherwise).
  const draftWaiting = factsGate !== undefined && draftPending(factsGate) && paymentConfirming !== true;
  const step =
    (choosable || draftWaiting) && !held && factsGate && factsGate.kind !== "off" && confirmFactsAction && reportFactsAction ? factsGate : null;
  // Issue #227: the address step, also under a sale hold: a tenant with no
  // site yet (hold `no_site`) is exactly the one whose build waits on the
  // street. Not while a payment confirms.
  const address = paymentConfirming !== true && ownerAddressShows(ownerAddress) ? ownerAddress : undefined;
  // With the step on, a plan button renders only for confirmed facts.
  const plansOpen = !factsGate || checkoutAllowed(factsGate);
  // Issue #172: which tab's sections draw. No tab, all of them.
  const on = (t: PortalTab) => tab === undefined || tab === t;
  const Wrap = tab === undefined ? LegacyMain : PortalFragment;
  // Issue #896: the facts are on My site, so Plan & domain links there while they wait.
  const factsLink =
    tab === "plan" && step?.kind === "needs_confirmation" ? (
      <p className="plans-wait">
        <a className="np-btn np-btn-ghost facts-link" href={tabHref("site", "facts-heading")}>
          {WAITING_LABEL.confirm_facts}
        </a>
      </p>
    ) : null;
  const cancelShows = (subscription.state === "active" || subscription.state === "past_due") && !cancelScheduledLine;
  return (
    <Wrap>
      <style>{ACCOUNT_CSS}</style>
      {tab === undefined ? (
      <header>
        <a href="/" className="np-eyebrow">
          CustomerReady
        </a>
        <h1 className="np-h1">{businessName}</h1>
        <div className="signed-in">
          <p className="np-small signed-in-as">Signed in as {email}</p>
          {signOutAction ? (
            <form action={signOutAction}>
              <button type="submit" className="np-btn np-btn-ghost sign-out-btn">
                Sign out
              </button>
            </form>
          ) : null}
        </div>
      </header>
      ) : null}

      {query.canceled && subscription.canceledAt ? (
        <p className="confirm" role="status">
          {cancelConfirmation(new Date(subscription.canceledAt).toLocaleDateString("en-US", { timeZone: timeZone ?? ownerTimeZone(null) }))}
        </p>
      ) : null}
      {query.plan === "changed" && embeddedBilling !== true ? (
        <p className="confirm" role="status">
          {PLAN_CHANGE_DONE_LINE}
        </p>
      ) : null}
      {errorMessage(query.error)}

      {tab === undefined ? (statusPanel ?? null) : null}

      {on("plan") ? (
      <section className="status np-card">
        <AccountStatusLine view={statusView} />
        {cancelScheduledLine ? (
          <p className="np-body cancel-scheduled" id="cancel">
            {cancelScheduledLine}
          </p>
        ) : null}
        {cancelScheduledLine && canceledBillLine ? <p className="np-body canceled-bill">{canceledBillLine}</p> : null}
        {/* docs/copy-funnel-spec.md 6.2, approved (docs/03 INV-28, sprint hh
            ruling): past due only, under the state line, the same in both
            modes and never waiting on the live flag or the read. The action
            reads the session id from the signed-in account's own record. */}
        {/* ADR-0067: with embedded billing on, the card is updated on /account/billing (its link is in the Billing
            section), so this block and its line naming the card processor never render. */}
        {subscription.state === "past_due" && embeddedBilling !== true ? (
          <div className="update-card" id="update-card">
            <form action={updateCardAction}>
              <button type="submit" className="np-btn np-btn-primary update-card-btn">
                {UPDATE_CARD_BUTTON}
              </button>
            </form>
            <p className="np-small fine">{UPDATE_CARD_LINE}</p>
          </div>
        ) : null}
        {subscription.state === "active" || subscription.state === "past_due" ? (
          <PublishedPanel
            subscription={subscription}
            previewLink={previewLink}
            renewal={renewal}
            publicAddress={publicAddress ?? null}
            linkText={tab === undefined ? undefined : PORTAL_PRIVATE_LINK_TEXT}
          />
        ) : (
          previewLink && (
            <p className="preview-link np-small">
              Preview: <a href={previewLink}>{tab === undefined ? previewLink : PORTAL_PRIVATE_LINK_TEXT}</a>
            </p>
          )
        )}
      </section>
      ) : null}

      {on("site") ? (publish ?? null) : null}

      {on("site") && (step || address) && confirmFactsAction && reportFactsAction ? (
        <FactsStep
          gate={step}
          confirmAction={confirmFactsAction}
          reportAction={reportFactsAction}
          notice={query.facts}
          timeZone={timeZone}
          address={address}
          liveSiteUp={liveSiteUp !== false}
        />
      ) : null}

      {on("site") && paymentConfirming !== true ? (townPages ?? null) : null}

      {/* PB1a: the hold wins. A claimed tenant's status line already says it;
          a canceled one gets it here, once, in the plans' place. */}
      {on("plan") && held && subscription.state === "canceled" ? (
        <section className="pick">
          <p className="np-body plans-held">{held}</p>
        </section>
      ) : null}

      {on("plan") && choosable && !held && (
        <section className="pick" id="plans">
          <h2 className="np-h2">{subscription.state === "canceled" ? "Resubscribe" : "Choose a plan"}</h2>
          {phoneMissing ? (
            <>
              <p className="np-body plans-wait no-phone">{NO_PHONE_LINE}</p>
              {factsLink}
              <TierLadder pack={packId} />
            </>
          ) : plansOpen ? (
            <TierLadder onAction={chooseTierAction} sale={tierSale} shopAddon={shopAddonOffered === true} pack={packId} />
          ) : (
            <>
              {/* L10-kk2: the ladder stays informational, with no button,
                  until the owner has confirmed the facts above. */}
              {factsGate?.kind === "needs_confirmation" ? <p className="np-small plans-wait">{FACTS_PLANS_WAIT_LINE}</p> : null}
              {factsLink}
              <TierLadder pack={packId} />
            </>
          )}
        </section>
      )}

      {/* Issue #62: an active plan with somewhere to move, and no cancel scheduled. */}
      {/* ADR-0067: with embedded billing on, plan changes are on /account/billing; this section never renders. */}
      {on("plan") && embeddedBilling !== true && subscription.state === "active" && !cancelScheduledLine && planTargets && planTargets.length > 0 ? (
        <section className="plan-switch" id="change-plan">
          <h2 className="np-h2">{PLAN_CHANGE_SECTION.heading}</h2>
          <p className="np-small">{PLAN_CHANGE_SECTION.intro}</p>
          <ul>
            {planTargets.map((tier) => (
              <li key={tier.id}>
                <a className="np-btn np-btn-ghost" href={`/account/plan?tier=${tier.id}`}>
                  {planChangeLinkLabel(tier)}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* ADR-0060: the store add-on on a running plan. */}
      {on("plan") && embeddedBilling !== true && subscription.state === "active" && !cancelScheduledLine && shopAddon ? (
        <section className="plan-switch" id="shop-addon">
          <h2 className="np-h2">Shop</h2>
          <p className="np-small">{shopAddonPriceLine()}</p>
          <p className="np-small">{PLAN_CHANGE_RULE_LINE}</p>
          <form action={shopAddon.action}>
            <input type="hidden" name="addon" value={shopAddon.on ? "remove" : "add"} />
            <input type="hidden" name="requestedAt" value={shopAddon.requestedAt} />
            {shopAddon.on ? null : (
              <label className="np-small">
                <input type="checkbox" name={SHOP_ADDON_FIELD} value={SHOP_ADDON_FIELD_VALUE} required /> {PLAN_EXTRAS_COPY.shopCheckbox}
              </label>
            )}
            <p>
              <button type="submit" className="np-btn np-btn-ghost">
                {shopAddon.on ? "Remove" : PLAN_CHANGE_HEADING}
              </button>
            </p>
          </form>
        </section>
      ) : null}

      {/* Embedded billing: the entry links, only from the server's boolean. */}
      {on("plan") && embeddedBilling === true ? (
        <section className="plan-switch" id="embedded-billing">
          <h2 className="np-h2">Billing</h2>
          <ul>
            {choosable && !held && plansOpen && !phoneMissing
              ? (embeddedPayTiers ?? []).map((tier) => (
                  <li key={tier.id}>
                    <a className="np-btn np-btn-ghost" href={`/account/billing/pay?tier=${tier.id}`}>
                      {`Pay for ${tier.name}, $${tier.priceUsd}/mo`}
                    </a>
                  </li>
                ))
              : null}
            {subscription.state === "active" || subscription.state === "past_due" || subscription.state === "canceled" ? (
              <li>
                <a className="np-btn np-btn-ghost" href="/account/billing">
                  Billing and card
                </a>
              </li>
            ) : null}
          </ul>
        </section>
      ) : null}

      {on("plan") ? (beforeCancel ?? null) : null}

      {on("plan") && cancelShows && embeddedBilling !== true && (
        <section className="cancel" id="cancel">
          <form action={cancelAction}>
            <button type="submit" className="np-btn np-btn-ghost cancel-btn">
              Cancel subscription
            </button>
          </form>
          <p className="np-small fine">
            {/* Issue #251: a paused plan's public site is offline, and so is one ops holds, so the general line's "stay up" is not shown. */}
            {cancelLine ?? (statusView.state === "paused" || publicSiteHeld ? CANCEL_BUTTON_FINE_PRINT_PAUSED : CANCEL_BUTTON_FINE_PRINT)}
          </p>
        </section>
      )}

      {on("requests") ? (leadCounts ?? null) : null}
      {changeRequests ?? null}

      {/* One row per paid charge, each chosen by its own receipt's flag; a
          row without one is left out. DISCLOSURE_GBP never waits on a flag. */}
      {on("plan") && subscription.receipts.length > 0 ? (
        <section className="receipts">
          {receiptRows.length > 0 ? (
            <>
              <h2 className="np-h2">Receipts</h2>
              <ul>
                {receiptRows.map((r) =>
                  r.testMarker ? (
                    <li key={r.key}>
                      <span className="test-marker">TEST</span> {r.text}
                    </li>
                  ) : (
                    <li key={r.key}>{r.text}</li>
                  ),
                )}
              </ul>
            </>
          ) : null}
          <p className="np-disclosure">{DISCLOSURE_GBP}</p>
        </section>
      ) : null}
    </Wrap>
  );
}

function LegacyMain({ children }: { children: ReactNode }) {
  return <main className="account np-container-narrow">{children}</main>;
}

function PortalFragment({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

function PublishedPanel({
  subscription,
  previewLink,
  renewal,
  publicAddress,
  linkText,
}: {
  subscription: SubscriptionRecord;
  previewLink: string | null;
  renewal: string | null;
  publicAddress: string | null;
  /** Issue #172: the portal names the private link in words, so the share token never shows as text. The public address still shows. */
  linkText?: string;
}) {
  const tier = subscription.tier ? tierById(subscription.tier) : null;
  // ADR-0034: the real address only while the site is live; until then the
  // private link line and the private link, exactly as before.
  const siteHref = publicAddress ? `https://${publicAddress}` : previewLink;
  return (
    <div className="published">
      {/* INV-28 ruling 2026-09-27 (sprint gg) item 3: only with a link to
          point at. `safePreviewLink` is null when PREVIEW_SHARE_SECRET is
          unset, and "the link below" would then name nothing. */}
      {publicAddress ? (
        <p className="np-body">{publicAddressLine(publicAddress)}</p>
      ) : previewLink ? (
        <p className="np-body">{ACCOUNT_PRIVATE_LINK_LINE}</p>
      ) : null}
      {tier ? <p className="np-disclosure">{disclosureFee(tier)}</p> : null}
      {/* No renewal date while paused (collection is paused with behavior
          void, so the page does not announce a charge that will not happen),
          nor when the read failed, since that could be a pause; the live
          line also drops for a scheduled cancel, past due or no charge. */}
      {renewal ? <p className="np-small renewal">{renewal}</p> : null}
      {siteHref ? (
        <p className="preview-link np-small">
          Your site: <a href={siteHref}>{publicAddress || !linkText ? siteHref : linkText}</a>
        </p>
      ) : null}
    </div>
  );
}

/**
 * Choose Foundation where checkout has no Stripe and the fake is not allowed
 * (issue #32). The address is `CONTACT_INBOX`, shown only through
 * `contactInbox()` (KK10-C1): while the inbox is not proven live the line
 * names no address, since none may be in served HTML.
 */
export function checkoutNotOpenLine(inbox: string | null = contactInbox()): string {
  return inbox ? `Checkout is not open yet. Email ${inbox}.` : "Checkout is not open yet.";
}

export const CHECKOUT_UNAVAILABLE_LINE = "We couldn't start checkout. Nothing was charged. Try again later.";

const ERROR_LINES: Readonly<Record<string, string>> = {
  signed_out: "Sign in again using your claim link.",
  email_mismatch: "This link no longer matches the account on file.",
  expired: "That link expired. Ask for a new one from your claim page.",
  used: "That link was already used. Ask for a new one from your claim page.",
  single_use_unavailable: "Sign-in isn't working right now. Try your link again later.",
  // Issue #102: a store failure while signing in, after the link checked out.
  sign_in_failed: "Sign-in didn't finish. Try your link again, or ask for a new one from your claim page.",
  bad_signature: "That link isn't valid.",
  malformed: "That link isn't valid.",
  cannot_choose_tier: "That action isn't available for your subscription's current state.",
  // Choose Foundation while a checkout is open that cannot be reused (ADR-0031).
  checkout_open: "A checkout is already open for your account, so we did not start another. It closes within a day. Try again then.",
  checkout_not_open: checkoutNotOpenLine(),
  // Issue #799, wording approved by Brendan 2026-12-16: checkout did not start. The page shows it only after `shownError` finds no payment.
  checkout_unavailable: CHECKOUT_UNAVAILABLE_LINE,
  cannot_cancel: "That action isn't available for your subscription's current state.",
  // Issue #897: only for a cancel that is known not to have happened (`scheduleCancel`).
  ...(contactInbox()
    ? {
        cancel_failed: `We couldn't cancel your plan. Nothing changed. Try again, or email ${contactInbox()}.`,
        cancel_unknown: `We couldn't confirm your cancel. Reload this page in a few minutes. If it doesn't say how long your site stays up, email ${contactInbox()}.`,
        cancel_already: `Your plan is already canceled. Questions? Email ${contactInbox()}.`,
      }
    : {}),
  ...SIGNED_IN_ERROR_LINES,
  nothing_to_cancel: "There's nothing to cancel yet.",
  // Issue #54: checkout refused a tenant with no phone.
  no_phone: NO_PHONE_LINE,
  // Issue #52: Stripe refuses a cancel at period end while invoice items wait to be billed (L6).
  cancel_pending_charges: CANCEL_PENDING_CHARGES_LINE,
  // docs/03 INV-28, sprint hh ruling, portal failure A: every refusal and error, the live gate included.
  portal_unavailable: PORTAL_FAILED_LINE,
  // Issue #62: plan switching.
  plan_change_failed: PLAN_CHANGE_FAILED_LINE,
  plan_payment_failed: PLAN_CHANGE_PAYMENT_FAILED_LINE,
  // L10-kk2, placeholders, only while FACT_CONFIRM_STEP_ENABLED is true
  // (KK6-M2): with the flag off a facts code typed into the address bar gets
  // the generic line it always got, never unapproved text.
  ...(FACT_CONFIRM_STEP_ENABLED ? FACTS_ERROR_LINES : {}),
};

// Every code `cancelAction` redirects with, bar signed_out.
const CANCEL_ERRORS: ReadonlySet<string> = new Set(["nothing_to_cancel", "cannot_cancel", "cancel_failed", "cancel_pending_charges", "cancel_already", "cancel_unknown"]);

export function errorMessage(error: string | undefined) {
  if (!error) return null;
  const text = Object.hasOwn(ERROR_LINES, error) ? ERROR_LINES[error] : "Something went wrong.";
  if (CANCEL_ERRORS.has(error)) return <CancelErrorLine text={text!} />;
  return (
    <p className="np-error" role="alert">
      {text}
    </p>
  );
}

// Comments about the rules below live here, outside the string: the string is sent to the browser as page HTML.
// Same as the claim page: accent, so the one way back reads as a link.
// No row renders (every receipt lacks its flag): the disclosure stands alone, set apart from the cancel line.
export const ACCOUNT_CSS = `
.account{padding:40px 20px 96px}
.account header{margin-bottom:20px}
.account header .np-eyebrow{display:inline-block;text-decoration:none;margin-bottom:8px;color:var(--np-accent)}
.account h1{margin:0 0 4px}
.signed-in{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px}
.signed-in .signed-in-as{margin:0;overflow-wrap:anywhere}
.sign-out-btn{min-height:44px;padding:8px 14px;font-size:14px}
.account-link-form{margin-top:20px}
.account-no-site{margin-top:16px}
.confirm{padding:12px 14px;border:1.5px solid var(--np-accent);border-radius:var(--np-radius-m);background:var(--np-surface-alt);margin:0 0 16px}
.status{margin-bottom:24px}
.state-line{margin:0 0 10px;font-weight:700;display:flex;align-items:flex-start;gap:9px}
.state-dot{width:9px;height:9px;margin-top:7px;flex:0 0 auto;border-radius:999px;background:var(--np-ink-muted)}
.state-dot.state-active{background:var(--np-accent)}
.state-dot.state-past_due{background:var(--np-danger)}
.state-dot.state-claimed{background:var(--np-ink-muted)}
.state-dot.state-paused{background:var(--np-ink-muted)}
.state-dot.state-canceled{background:var(--np-ink-muted)}
.canceled-keeps{margin:0 0 12px;display:grid;gap:12px}
.canceled-keeps .exit{display:grid;gap:8px;padding:14px 16px;background:var(--np-surface-alt);
  border-radius:var(--np-radius-m)}
.published p{margin:6px 0}
.preview-link a{word-break:break-all}
.pick h2, .receipts h2{margin:28px 0 12px}
.plans-wait{margin:0 0 12px}
.facts-link{display:inline-flex;align-items:center;min-height:44px;text-decoration:none}
.cancel{margin-top:24px}
.plan-switch h2{margin:28px 0 8px}
.plan-switch ul{list-style:none;margin:12px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:10px}
@media (max-width:640px){.plan-switch ul{flex-direction:column}.plan-switch .np-btn{display:block;text-align:center}}
.cancel-btn{border-color:var(--np-danger);color:var(--np-danger)}
.cancel .fine{margin-top:8px}
.update-card{margin:4px 0 14px}
.update-card .fine{margin:8px 0 0}
.receipts ul{list-style:none;padding:0;margin:8px 0 12px}
.receipts>.np-disclosure:first-child{margin-top:28px}
.receipts li{padding:8px 0;border-bottom:1px solid var(--np-line);font-size:14px}
.test-marker{font-weight:800;color:var(--np-danger);font-size:12px;letter-spacing:.04em}
.change-requests{margin:24px 0}
.change-head{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;margin-bottom:12px}
.change-head .np-eyebrow{margin:0 0 4px;color:var(--np-accent)}
.change-head .np-h2{margin:0}
.change-allowance{margin:0;padding:8px 10px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);
  font-size:13px;font-weight:800;text-align:right;min-width:160px}
.change-promise{margin:0 0 14px}
.change-sent{margin:0 0 12px;padding:12px 14px;border:1.5px solid var(--np-accent);border-radius:var(--np-radius-m);background:var(--np-surface-alt)}
.change-due{font-weight:700}
.change-form{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:end}
.change-form label{display:grid;gap:6px;font-weight:800;font-size:14px}
.change-form input,.change-form textarea{width:100%;box-sizing:border-box;border:2px solid var(--np-line);border-radius:var(--np-radius-s);
  padding:10px 12px;font:inherit;background:var(--np-surface)}
.change-form textarea{resize:vertical}
.change-form .change-detail{grid-column:1 / -1}
.change-form button{justify-self:start}
.change-history{margin-top:22px}
.change-history h3{margin:0 0 10px}
.change-history ul{list-style:none;margin:0;padding:0;border:1px solid var(--np-line);border-radius:var(--np-radius-s);overflow:hidden}
.change-history li{display:grid;grid-template-columns:1fr auto;gap:12px;padding:12px 14px;border-bottom:1px solid var(--np-line)}
.change-history li:last-child{border-bottom:none}
.change-summary{margin:0 0 4px;font-weight:800}
.change-detail-text{margin:6px 0 0;white-space:pre-wrap}
.change-status{align-self:start;white-space:nowrap;border:1px solid var(--np-line);border-radius:999px;padding:4px 8px;
  font-size:12px;font-weight:800}
.change-status-received{color:var(--np-ink-muted)}
.change-status-in_progress{border-color:var(--np-accent);color:var(--np-accent)}
.change-status-done{background:var(--np-ink);color:var(--np-surface);border-color:var(--np-ink)}
@media (max-width:640px){
  .change-head{display:grid}
  .change-allowance{text-align:left;min-width:0}
  .change-form{grid-template-columns:1fr}
  .change-history li{grid-template-columns:1fr}
  .change-status{justify-self:start}
}
`;
