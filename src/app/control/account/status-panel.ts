import { tierById } from "@/lib/providers/billing";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { OwnerDomainView } from "@/app/_lib/domains/owner";
import type { OwnerChangeRequestView } from "@/app/_lib/change-requests/store";
import type { AccountDisplayState, ClaimedFactsState } from "./status";

/**
 * The "Your site" panel at the top of /account: where the owner's site stands
 * and the one thing to do next. Pure, built only from what `page.tsx` already
 * read (the subscription record, the display state and state line from
 * `accountModel`, the facts gate kind, the sale hold, the domain view, the
 * lead switch and the change-request view). No read of its own, no flag of
 * its own. Every value says what is true today, and where a read cannot say,
 * the panel says less.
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
  readonly domain: OwnerDomainView;
  /** `ownerLeadCountVisible(subscription)`: the lead switch on and a published site. */
  readonly leadsVisible: boolean;
  readonly change: Pick<OwnerChangeRequestView, "allowance" | "used"> | null;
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
});

export const TEST_MODE_DETAIL = "Test mode, no card charged";
export const SITE_PRIVATE = "Private link only";
export const COMING_SOON = "Coming soon";
export const NOTHING_TO_DO = "Nothing to do right now.";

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

function planRow({ subscription }: StatusPanelInput): StatusRow {
  if (subscription.state === "canceled") return row("plan", "Plan", "No plan");
  if (!onPlan(subscription.state) || subscription.tier === null) return row("plan", "Plan", "No plan yet");
  const tier = tierById(subscription.tier);
  // Mode-worded only on the record's own flag (INV-28): a null flag says neither.
  return row("plan", "Plan", `${tier.name}, $${tier.priceUsd} a month`, subscription.live === false ? TEST_MODE_DETAIL : null);
}

function paymentRow({ subscription, displayState, stateLine }: StatusPanelInput): StatusRow {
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
 * Public only where a custom domain serves: `resolve_custom_domain` answers
 * for a verified domain on a live, published, paid tenant, which is exactly
 * when the domain view shows a verified row. Every other site is reached only
 * through its private share-token link.
 */
function publicDomain(domain: OwnerDomainView): string | null {
  return domain.kind === "connected" && domain.row.status === "verified" ? domain.row.domain : null;
}

function siteRow({ domain }: StatusPanelInput): StatusRow {
  const host = publicDomain(domain);
  return row("site", "Site", host ? `Public at ${host}` : SITE_PRIVATE);
}

function domainRow({ domain }: StatusPanelInput): StatusRow {
  if (domain.kind !== "connected") return row("domain", "Your domain", "Not connected");
  switch (domain.row.status) {
    case "verified":
      return row("domain", "Your domain", "Connected");
    case "misconfigured":
      return row("domain", "Your domain", "Needs a fix");
    default:
      return row("domain", "Your domain", "Waiting on DNS");
  }
}

/**
 * "On" only where a live form could serve: the lead switch on (LEAD_CAPTURE_LIVE
 * included) with a published site, an active live-mode plan, and a site that
 * is public. Any one missing, the form is inert, so the row says Coming soon.
 */
function quoteFormRow({ subscription, domain, leadsVisible }: StatusPanelInput): StatusRow {
  const on = leadsVisible && subscription.state === "active" && subscription.live === true && publicDomain(domain) !== null;
  return row("quote_form", "Quote form", on ? "On" : COMING_SOON);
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
 * held (PB1) or facts that cannot be shown leave the owner nothing to do.
 */
export function nextStep(input: StatusPanelInput): NextStep {
  const { subscription, facts, saleHeld, domain, change } = input;
  if (subscription.state === "claimed" || subscription.state === "canceled") {
    if (saleHeld) return NONE;
    if (facts === "needs_confirmation") return step("confirm_facts", "Confirm your facts", PANEL_ANCHORS.facts);
    if (facts === "held") return step("fact_report", "See your open fact report", PANEL_ANCHORS.facts);
    if (facts === "unavailable") return NONE;
    return step("choose_plan", "Choose a plan", PANEL_ANCHORS.plans);
  }
  if (subscription.state === "past_due") return step("update_card", "Update your card", PANEL_ANCHORS.updateCard);
  if (subscription.state !== "active") return NONE;
  if (domain.kind === "none") return step("connect_domain", "Connect your domain", PANEL_ANCHORS.domain);
  if (domain.kind === "connected" && domain.row.status !== "verified") {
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
