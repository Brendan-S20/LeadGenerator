import { tierById } from "@/lib/providers/billing";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { domainDisplay, liveDomainOf, type OwnerDomainView } from "@/app/_lib/domains/display";
import type { OwnerChangeRequestView } from "@/app/_lib/change-requests/store";
import type { AccountDisplayState, ClaimedFactsState } from "./status";

/**
 * The "Your site" panel at the top of /account: where the owner's site stands
 * and the one thing to do next. Pure, built only from what `page.tsx` already
 * read or decided (the subscription record, the display state and state line
 * from `accountModel`, the facts gate kind, the sale hold, the billing gate,
 * the domain view, the lead eligibility answer, the change-request view and
 * the confirming answer).
 * No read of its own, no flag of its own. Every value says what is true
 * today, and where a read cannot say, the panel says less.
 */

export type StatusRowKey = "plan" | "payment" | "site" | "domain" | "quote_form" | "changes";

export interface StatusRow {
  readonly key: StatusRowKey;
  readonly label: string;
  readonly value: string;
  /** A second, smaller line under the value, or null. */
  readonly detail: string | null;
}

export type NextStepKey =
  | "confirm_facts"
  | "fact_report"
  | "choose_plan"
  | "update_card"
  | "review_site"
  | "connect_domain"
  | "finish_domain"
  | "change_request"
  | "none";

export interface NextStep {
  readonly key: NextStepKey;
  readonly label: string;
  /** An anchor on this page, or null when there is nothing to do. */
  readonly href: string | null;
}

export interface StatusPanel {
  readonly rows: readonly StatusRow[];
  readonly next: NextStep;
}

export interface StatusPanelInput {
  readonly subscription: Pick<SubscriptionRecord, "state" | "tier" | "live" | "publishedAt">;
  /** `accountModel(...).displayState`: paused and unknown come from the provider read. */
  readonly displayState: AccountDisplayState;
  /** `accountModel(...).line`: for past due, the approved retry line, or null. */
  readonly stateLine: string | null;
  /** The confirm step's gate kind as `page.tsx` read it (`off` when not read). */
  readonly facts: ClaimedFactsState;
  /** PB1: plans are held for this tenant. */
  readonly saleHeld: boolean;
  /**
   * `liveCheckoutWouldOpen(billingGateOf(env))`, the landing's own test for
   * whether choosing a plan would open a live checkout. False today.
   */
  readonly checkoutLive: boolean;
  readonly domain: OwnerDomainView;
  /**
   * `leadFormState(slug, ...).live` for the surface this tenant's site is
   * served on: whether a visitor would get a working quote form right now.
   */
  readonly quoteFormLive: boolean;
  readonly change: Pick<OwnerChangeRequestView, "allowance" | "used"> | null;
  /**
   * `paymentConfirming(...)` from `./confirming`: back from Stripe with a
   * paid session before the webhook landed. True only on a claimed or
   * canceled record. The panel then says the payment is in and offers no
   * plan to choose, so it agrees with the status card under it.
   */
  readonly paymentConfirming: boolean;
  /**
   * ADR-0034: the address the site is public at while it is live (the
   * verified custom domain, else `<slug>.customerready.app`), or null while
   * it is not. Omitted, the Site row reads the domain view alone, as before.
   */
  readonly publicHost?: string | null;
  /** ADR-0034: the review step is open and these pages are not confirmed yet. Omitted, false. */
  readonly reviewNeeded?: boolean;
  /**
   * Issue #251: ops holds the public site offline (a hold, a take-down, or an
   * open take-down request) and the owner's publish is refused. Omitted, false.
   */
  readonly publishHeld?: boolean;
}

/**
 * The anchors the next step links to. Each is an id the page already renders
 * when the step can be the next one: the facts step heading, the plans
 * section, the update-card control, the domain heading and the change-request
 * heading.
 */
export const PANEL_ANCHORS = Object.freeze({
  facts: "#facts-heading",
  plans: "#plans",
  updateCard: "#update-card",
  domain: "#domain-h",
  changes: "#change-requests-h",
  publish: "#publish-h",
});

export const TEST_MODE_DETAIL = "Test mode, no card charged";
export const SITE_PRIVATE = "Private link only";
export const COMING_SOON = "Coming soon";
export const NOTHING_TO_DO = "Nothing to do right now.";
export const PAYMENT_RECEIVED = "Payment received";
export const CONFIRMING_PLAN_DETAIL = "Confirming your plan";
export const PAYMENT_CONFIRMING = "Confirming";

export function statusPanel(input: StatusPanelInput): StatusPanel {
  const rows: StatusRow[] = [planRow(input), paymentRow(input), siteRow(input), domainRow(input), quoteFormRow(input)];
  const changes = changesRow(input);
  if (changes) rows.push(changes);
  return { rows, next: nextStep(input) };
}

/** A plan the owner is paying on, or paid on and now owes. */
function onPlan(state: SubscriptionRecord["state"]): boolean {
  return state === "active" || state === "past_due";
}

/** Where a plan can be chosen: no plan yet, or a canceled one. */
function choosableState(state: SubscriptionRecord["state"]): boolean {
  return state === "claimed" || state === "canceled";
}

/** The confirming answer, only on a record it can be true for. */
function confirming({ subscription, paymentConfirming }: StatusPanelInput): boolean {
  return paymentConfirming && choosableState(subscription.state);
}

function planRow(input: StatusPanelInput): StatusRow {
  const { subscription, saleHeld, checkoutLive } = input;
  if (confirming(input)) return row("plan", "Plan", PAYMENT_RECEIVED, CONFIRMING_PLAN_DETAIL);
  if (!onPlan(subscription.state) || subscription.tier === null) {
    // Where a plan can be chosen now, say what choosing one would charge: the
    // landing's billing gate, so the two pages agree. Held plans say nothing.
    const choosable = choosableState(subscription.state) && !saleHeld;
    const detail = choosable && !checkoutLive ? TEST_MODE_DETAIL : null;
    return row("plan", "Plan", subscription.state === "canceled" ? "No plan" : "No plan yet", detail);
  }
  const tier = tierById(subscription.tier);
  // Mode-worded only on the record's own flag (INV-28): a null flag says neither.
  return row("plan", "Plan", `${tier.name}, $${tier.priceUsd} a month`, subscription.live === false ? TEST_MODE_DETAIL : null);
}

function paymentRow(input: StatusPanelInput): StatusRow {
  const { subscription, displayState, stateLine } = input;
  if (confirming(input)) return row("payment", "Payment", PAYMENT_CONFIRMING);
  switch (subscription.state) {
    case "active":
      // A failed provider read cannot tell paused from active, so it claims neither.
      if (displayState === "unknown") return row("payment", "Payment", "Can't check right now");
      return row("payment", "Payment", displayState === "paused" ? "Paused" : "Active");
    case "past_due":
      return row("payment", "Payment", "Past due", stateLine);
    case "canceled":
      return row("payment", "Payment", "Canceled");
    default:
      return row("payment", "Payment", "None");
  }
}

/**
 * Public only where a custom domain serves with SSL: the cert is issued and
 * `resolve_custom_domain` answered this tenant on this read (`liveDomainOf`).
 * Every other site is reached only through its private share-token link.
 */
function publicDomain(domain: OwnerDomainView): string | null {
  return liveDomainOf(domain);
}

function siteRow({ domain, publicHost }: StatusPanelInput): StatusRow {
  // With the publish read given, public only while live (ADR-0034): a
  // verified domain on a site that is not live serves nothing.
  const host = publicHost !== undefined ? publicHost : publicDomain(domain);
  return row("site", "Site", host ? `Public at ${host}` : SITE_PRIVATE);
}

/**
 * `none` is the only kind where the owner can connect a domain now. Before
 * that (`not_yet`: no active, live-mode, published plan) or where this
 * deployment has no domain table (`unsupported`), the pricing card already
 * calls the domain Coming soon, so the panel does too.
 */
function domainRow({ domain }: StatusPanelInput): StatusRow {
  if (domain.kind === "not_yet" || domain.kind === "unsupported") return row("domain", "Your domain", COMING_SOON);
  if (domain.kind === "none") return row("domain", "Your domain", "Not connected");
  switch (domainDisplay(domain.row, domain.serving)) {
    case "live":
      return row("domain", "Your domain", "Connected");
    case "ssl_pending":
      return row("domain", "Your domain", "SSL pending");
    case "not_serving":
      return row("domain", "Your domain", "Checking");
    case "misconfigured":
    case "ssl_failed":
      return row("domain", "Your domain", "Needs a fix");
    default:
      return row("domain", "Your domain", "Waiting on DNS");
  }
}

/** "On" only when the lead eligibility check says the form is live; otherwise it is inert, so Coming soon. */
function quoteFormRow({ quoteFormLive }: StatusPanelInput): StatusRow {
  return row("quote_form", "Quote form", quoteFormLive ? "On" : COMING_SOON);
}

function changesLeft(change: NonNullable<StatusPanelInput["change"]>): number {
  return Math.max(0, change.allowance.limit - change.used);
}

function changesRow({ change }: StatusPanelInput): StatusRow | null {
  if (change === null) return null;
  const period = change.allowance.period === "quarter" ? "this quarter" : "this month";
  return row("changes", `Changes left ${period}`, `${changesLeft(change)} of ${change.allowance.limit}`);
}

/**
 * The first unmet of: confirm your facts, the open fact report, choose a
 * plan, update your card, connect your domain, send a change request. Plans
 * held (PB1), a payment being confirmed, or facts that cannot be shown leave
 * the owner nothing to do.
 */
export function nextStep(input: StatusPanelInput): NextStep {
  const { subscription, facts, saleHeld, domain, change } = input;
  if (choosableState(subscription.state)) {
    if (saleHeld || confirming(input)) return NONE;
    if (facts === "needs_confirmation") return step("confirm_facts", "Confirm your facts", PANEL_ANCHORS.facts);
    if (facts === "held") return step("fact_report", "See your open fact report", PANEL_ANCHORS.facts);
    if (facts === "unavailable") return NONE;
    return step("choose_plan", "Choose a plan", PANEL_ANCHORS.plans);
  }
  if (subscription.state === "past_due") return step("update_card", "Update your card", PANEL_ANCHORS.updateCard);
  if (subscription.state !== "active") return NONE;
  // ADR-0041: an operator updated the facts and a draft waits for the owner.
  if (facts === "needs_confirmation") return step("confirm_facts", "Confirm your facts", PANEL_ANCHORS.facts);
  // Issue #251: a paused plan's public site is offline, and a held one cannot go
  // public from here, so neither is invited to publish, connect a domain or ask
  // for a change. The owner turns a pause off by replying to us, not from a page.
  if (input.displayState === "paused" || input.publishHeld === true) return NONE;
  if (input.reviewNeeded === true) return step("review_site", "Review your site and publish it", PANEL_ANCHORS.publish);
  if (domain.kind === "none") return step("connect_domain", "Connect your domain", PANEL_ANCHORS.domain);
  if (domain.kind === "connected" && liveDomainOf(domain) === null) {
    return step("finish_domain", "Finish connecting your domain", PANEL_ANCHORS.domain);
  }
  if (change !== null && changesLeft(change) > 0) return step("change_request", "Send a change request", PANEL_ANCHORS.changes);
  return NONE;
}

const NONE: NextStep = Object.freeze({ key: "none", label: NOTHING_TO_DO, href: null });

function step(key: NextStepKey, label: string, href: string): NextStep {
  return { key, label, href };
}

function row(key: StatusRowKey, label: string, value: string, detail: string | null = null): StatusRow {
  return { key, label, value, detail };
}
