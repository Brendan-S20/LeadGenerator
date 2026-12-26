import type { SubscriptionState } from "@/app/_lib/billing/state";
import type { TenantStatus } from "@/lib/providers/db/types";
import { PUBLIC_SITES_INDEXABLE } from "@/app/control/_components/launch-flags";

/**
 * The one status model (issue #168). Every operator and customer screen that
 * names where a business stands reads its words from here, so one label
 * cannot cover two different facts. Five dimensions, kept apart on purpose:
 *
 *   stage      where the business is with us, as a person would say it
 *   site       what a visitor to the public address gets
 *   approval   what the business itself has confirmed: its facts, its pages
 *   billing    what the subscription record says about money
 *   work       a thing someone has to do: type, owner, due, priority, done
 *
 * Two rules the mapping holds, from the issue: payment is never inferred from
 * publication (an outreach site is public and unpaid), and business approval
 * is never inferred from generation (a ready site is a draft until the
 * business confirms its facts and reviews its pages).
 *
 * The inputs are the stored states as the stores write them today
 * (`tenants.status`, the publish ledger, `subscriptions.state` and `.live`,
 * the generation record, the confirm step's gate), never a label another
 * screen made up. `statusOf` is the single mapping; `model.test.ts` holds a
 * case for every existing stored state.
 */

// ------------------------------------------------------------------ stage

export type CustomerStage =
  | "new_request"
  | "researching"
  | "draft_ready"
  | "awaiting_business_review"
  | "ready_to_subscribe"
  | "active_customer"
  | "paused_or_canceled";

export const CUSTOMER_STAGES: readonly CustomerStage[] = [
  "new_request",
  "researching",
  "draft_ready",
  "awaiting_business_review",
  "ready_to_subscribe",
  "active_customer",
  "paused_or_canceled",
];

export const CUSTOMER_STAGE_LABEL: Readonly<Record<CustomerStage, string>> = {
  new_request: "New request",
  researching: "Researching",
  draft_ready: "Draft ready",
  awaiting_business_review: "Awaiting business review",
  ready_to_subscribe: "Ready to subscribe",
  active_customer: "Active customer",
  paused_or_canceled: "Paused or canceled",
};

// ------------------------------------------------------------------- site

export type SiteVisibility = "private_draft" | "outreach" | "customer_live" | "offline";

export const SITE_VISIBILITIES: readonly SiteVisibility[] = ["private_draft", "outreach", "customer_live", "offline"];

export const SITE_VISIBILITY_LABEL: Readonly<Record<SiteVisibility, string>> = {
  private_draft: "Private draft",
  outreach: "Outreach site",
  customer_live: "Customer-approved live site",
  offline: "Offline",
};

/** The second line under the label, where the label alone would mislead. */
export const SITE_VISIBILITY_NOTE: Readonly<Record<SiteVisibility, string | null>> = {
  private_draft: "share link only",
  outreach: "public, with the unreviewed notice",
  customer_live: "paid plan serves it",
  offline: null,
};

export interface SiteStanding {
  readonly visibility: SiteVisibility;
  /** Why it is offline, or what qualifies the label (an outreach site is not bought). Null when nothing does. */
  readonly cause: string | null;
  readonly publishedAt: string | null;
}

// --------------------------------------------------------------- approval

export type FactsApproval = "unconfirmed" | "confirmed";
export type PagesApproval = "awaiting_review" | "approved";

export const FACTS_APPROVAL_LABEL: Readonly<Record<FactsApproval, string>> = {
  unconfirmed: "Facts unconfirmed",
  confirmed: "Facts confirmed",
};

export const PAGES_APPROVAL_LABEL: Readonly<Record<PagesApproval, string>> = {
  awaiting_review: "Pages awaiting review",
  approved: "Pages approved",
};

/** The label when the store could not say (the step is off, or the read failed). */
export const APPROVAL_UNKNOWN_LABEL = "not read";

export interface Approval {
  /** Null when the confirm step is off or its read failed: nothing is claimed either way. */
  readonly facts: FactsApproval | null;
  /** Null when the publish record could not be read. */
  readonly pages: PagesApproval | null;
}

// ---------------------------------------------------------------- billing

export type BillingStatus = "no_plan" | "checkout_pending" | "active" | "past_due" | "canceled";

export const BILLING_STATUSES: readonly BillingStatus[] = ["no_plan", "checkout_pending", "active", "past_due", "canceled"];

export const BILLING_LABEL: Readonly<Record<BillingStatus, string>> = {
  no_plan: "No plan",
  checkout_pending: "Checkout pending",
  active: "Active",
  past_due: "Past due",
  canceled: "Canceled",
};

/** The marker beside a billing label whose record says the money was not real. */
export const TEST_MARK = "Test";

export interface Billing {
  readonly status: BillingStatus;
  /** True when the record itself says test money: its own live flag false, or a test receipt or session. Never inferred from the environment. */
  readonly test: boolean;
  /** The record's own mode. Null when it holds none, or there is no plan. */
  readonly mode: "test" | "live" | null;
  /** Collection paused at the provider by an operator pause (the tenant status says so). Not a billing state of its own. */
  readonly paused: boolean;
}

// ------------------------------------------------------------------- work

export type WorkOwner = "operator" | "business" | "brendan";
export type WorkPriority = "now" | "soon" | "later";

export interface WorkItem {
  /** What kind of thing it is: "change request", "photo review", "fact report", and so on. */
  readonly type: string;
  readonly owner: WorkOwner;
  /** ISO date or date-time, or null when nothing sets one. */
  readonly due: string | null;
  readonly priority: WorkPriority;
  readonly done: boolean;
}

export const WORK_OWNER_LABEL: Readonly<Record<WorkOwner, string>> = {
  operator: "Operator",
  business: "The business",
  brendan: "Brendan",
};

export const WORK_PRIORITY_LABEL: Readonly<Record<WorkPriority, string>> = {
  now: "Now",
  soon: "Soon",
  later: "Later",
};

/** One line for a work item: type, who, due, priority, and whether it is done. */
export function workLabel(item: WorkItem, now: Date = new Date()): string {
  const due = item.due === null ? "no due date" : `due ${item.due.slice(0, 10)}${isLate(item.due, now) ? ", late" : ""}`;
  return `${item.type}: ${WORK_OWNER_LABEL[item.owner]}, ${due}, ${WORK_PRIORITY_LABEL[item.priority].toLowerCase()}${item.done ? ", done" : ""}`;
}

function isLate(due: string, now: Date): boolean {
  const t = Date.parse(due);
  return Number.isFinite(t) && t < now.getTime();
}

// ------------------------------------------------------------ the inputs

/** What the prospect store holds for a slug, plus "request" for a /start request with no prospect record yet. */
export type RecordKind = "request" | "record" | "crawl_only" | "missing" | "unreadable";

export type GenerationKind = "none" | "generating" | "ready" | "failed";

/** The confirm step's gate kind (`FactsGate["kind"]`), restated so this module imports nothing of the step. */
export type FactsGateKind = "off" | "unavailable" | "held" | "needs_confirmation" | "confirmed";

/** The owner's review of the pages as the publish record holds it. */
export type PagesReviewKind = "none" | "stale" | "current";

/** `publish_events.result` on an outreach publish (`OUTREACH_RESULT` in publish/outreach.ts; the string, so this module imports no store). */
export const OUTREACH_PUBLISH_RESULT = "outreach";

export interface StoredStates {
  readonly record: RecordKind;
  readonly generation: GenerationKind;
  /** `tenants.status`. Null when there is no publish record, which the store reads as preview. */
  readonly tenantStatus: TenantStatus | null;
  readonly publishedAt: string | null;
  /** The last `publish` ledger row's result, or null. */
  readonly lastPublishResult: string | null;
  /** The last `unpublish` ledger row's result, or null. */
  readonly lastUnpublishResult: string | null;
  readonly subscriptionState: SubscriptionState;
  /** `subscriptions.live`: true live money, false test money, null not known. */
  readonly subscriptionLive: boolean | null;
  /** The record's receipts or checkout session say test money. */
  readonly testReceipts?: boolean;
  /** The confirm step's gate kind, or null when not read. */
  readonly facts: FactsGateKind | null;
  /** The owner's review of the stored pages, or null when the publish record was not read. */
  readonly pagesReview: PagesReviewKind | null;
}

export interface StatusModel {
  readonly stage: CustomerStage;
  readonly site: SiteStanding;
  readonly approval: Approval;
  readonly billing: Billing;
}

// ---------------------------------------------------------------- mapping

/** The plan states a published site is served on (migration 0035's rule, restated). */
function planServes(state: SubscriptionState): boolean {
  return state === "active" || state === "past_due";
}

const OFFLINE_CAUSE: Readonly<Record<string, string>> = {
  paused: "paused",
  canceled: "plan canceled",
  offboarding: "offboarding",
  operator_hold: "operator hold",
  owner_takedown_request: "take-down request",
};

/**
 * What a visitor to the public address gets. `live` is not one thing: an
 * outreach publish nobody has bought is public with the unreviewed notice; a
 * paid plan serves the site without it; a `live` status whose plan no longer
 * serves is offline, with the plan as the cause, because that is what the
 * visitor gets.
 */
export function siteStandingOf(
  s: Pick<StoredStates, "tenantStatus" | "publishedAt" | "lastPublishResult" | "lastUnpublishResult" | "subscriptionState" | "subscriptionLive">,
): SiteStanding {
  const publishedAt = s.publishedAt;
  const plan = s.subscriptionState;
  switch (s.tenantStatus) {
    case null:
    case "preview":
      return { visibility: "private_draft", cause: null, publishedAt };
    case "live":
      if (!publishedAt) return { visibility: "offline", cause: "no publish date", publishedAt };
      if ((plan === "none" || plan === "claimed") && s.lastPublishResult === OUTREACH_PUBLISH_RESULT) {
        return { visibility: "outreach", cause: "not bought", publishedAt };
      }
      if (!planServes(plan)) return { visibility: "offline", cause: `not served: plan ${plan.replace("_", " ")}`, publishedAt };
      // 0035 and 0039 serve a paid plan only with a known mode (`s.live is not null`).
      if (s.subscriptionLive === null) return { visibility: "offline", cause: "not served: plan mode unknown", publishedAt };
      return { visibility: "customer_live", cause: null, publishedAt };
    case "publishing":
      return { visibility: "offline", cause: "publish did not finish", publishedAt };
    case "paused":
      return { visibility: "offline", cause: (s.lastUnpublishResult && OFFLINE_CAUSE[s.lastUnpublishResult]) ?? "paused", publishedAt };
    case "offboarding":
      return { visibility: "offline", cause: (s.lastUnpublishResult && OFFLINE_CAUSE[s.lastUnpublishResult]) ?? "offboarding", publishedAt };
    case "closed":
      return { visibility: "offline", cause: "closed", publishedAt };
  }
}

/** The subscription record's own words. Nothing here reads publication. */
export function billingOf(
  s: Pick<StoredStates, "subscriptionState" | "subscriptionLive" | "testReceipts" | "tenantStatus" | "lastUnpublishResult">,
): Billing {
  const status: BillingStatus =
    s.subscriptionState === "none"
      ? "no_plan"
      : s.subscriptionState === "claimed"
        ? "checkout_pending"
        : s.subscriptionState;
  const mode = s.subscriptionState === "none" || s.subscriptionLive === null ? null : s.subscriptionLive ? "live" : "test";
  const test = s.subscriptionLive === false || s.testReceipts === true;
  // An operator hold or a take-down request also sets `paused`; that is the site, not the plan.
  const planPause = s.lastUnpublishResult === null || s.lastUnpublishResult === "paused";
  const paused = s.tenantStatus === "paused" && s.subscriptionState === "active" && planPause;
  return { status, test, mode, paused };
}

/** What the business has confirmed. A ready site says nothing here. */
export function approvalOf(s: Pick<StoredStates, "facts" | "pagesReview">): Approval {
  const facts: FactsApproval | null =
    s.facts === "confirmed" ? "confirmed" : s.facts === "needs_confirmation" || s.facts === "held" ? "unconfirmed" : null;
  const pages: PagesApproval | null = s.pagesReview === null ? null : s.pagesReview === "current" ? "approved" : "awaiting_review";
  return { facts, pages };
}

/**
 * Where the business is with us. Reads the record, the plan and the confirm
 * step; never the publish status, because an outreach site that is public
 * is still a draft the business has not seen.
 */
export function customerStageOf(
  s: Pick<StoredStates, "record" | "generation" | "subscriptionState" | "facts" | "tenantStatus" | "lastUnpublishResult">,
): CustomerStage {
  if (s.record === "request") return "new_request";
  if (s.record !== "record") return "researching";
  switch (s.subscriptionState) {
    case "canceled":
      return "paused_or_canceled";
    case "active":
    case "past_due":
      return billingOf({ ...s, subscriptionLive: null }).paused ? "paused_or_canceled" : "active_customer";
    case "claimed":
      // The confirm step gates checkout: confirmed facts (or the step off) can subscribe; anything else waits on the business. An unread gate waits too, since nothing says it may buy.
      return s.facts === "confirmed" || s.facts === "off" ? "ready_to_subscribe" : "awaiting_business_review";
    case "none":
      return s.generation === "ready" ? "draft_ready" : "researching";
  }
}

/** The single mapping from stored states to the five dimensions (work items come from their own queues). */
export function statusOf(s: StoredStates): StatusModel {
  const site = siteStandingOf(s);
  const approval = approvalOf(s);
  const billing = billingOf(s);
  return {
    stage: customerStageOf(s),
    // A paid site the business has not reviewed is still served; say so beside the label rather than fold it into "approved".
    site:
      site.visibility === "customer_live" && approval.pages === "awaiting_review"
        ? { ...site, cause: "paid, but the business has not reviewed these pages" }
        : site,
    approval,
    billing,
  };
}

// ----------------------------------------------------------------- labels

export function stageLabel(stage: CustomerStage): string {
  return CUSTOMER_STAGE_LABEL[stage];
}

export function siteLabel(site: Pick<SiteStanding, "visibility">): string {
  return SITE_VISIBILITY_LABEL[site.visibility];
}

/** The billing words, with the test marker when the record says so: "Active (Test)". */
export function billingLabel(billing: Pick<Billing, "status" | "test" | "paused">): string {
  const base = billing.paused ? `${BILLING_LABEL[billing.status]}, collection paused` : BILLING_LABEL[billing.status];
  return billing.test ? `${base} (${TEST_MARK})` : base;
}

export function factsLabel(facts: FactsApproval | null): string {
  return facts === null ? `Facts ${APPROVAL_UNKNOWN_LABEL}` : FACTS_APPROVAL_LABEL[facts];
}

export function pagesLabel(pages: PagesApproval | null): string {
  return pages === null ? `Pages ${APPROVAL_UNKNOWN_LABEL}` : PAGES_APPROVAL_LABEL[pages];
}

// ------------------------------------------------------- owner wording

/**
 * The site dimension in a business owner's words, for the subscriber portal
 * (issue #172). The operator labels above say what the record says ("Outreach
 * site", "Customer-approved live site"); an owner needs the same facts said
 * to them. Every owner label maps from one `SiteVisibility` plus the pages
 * approval, never from a guess, so the portal and the back house cannot
 * disagree about whether a site is live.
 *
 *   paid_live        customer_live on an active plan, pages approved or not read
 *   live_unreviewed  customer_live on an active plan, pages awaiting review (still served)
 *   live_past_due    customer_live on a past-due plan: served, but not paid (INV-28: never "Paid")
 *   test_live        customer_live on an active TEST plan (`subscriptions.live` false): never "Paid"
 *   test_live_unreviewed  the same, pages awaiting review
 *   awaiting_review  private_draft, a review is open and not confirmed
 *   private_preview  private_draft otherwise
 *   public_preview   outreach: public with the unreviewed notice, not bought
 *   offline          offline, for any cause
 */
export type OwnerSiteStatus =
  | "paid_live"
  | "live_unreviewed"
  | "live_past_due"
  | "test_live"
  | "test_live_unreviewed"
  | "awaiting_review" | "private_preview" | "public_preview" | "offline";

export const OWNER_SITE_LABEL: Readonly<Record<OwnerSiteStatus, string>> = {
  paid_live: "Paid site live",
  live_unreviewed: "Paid site live, awaiting your review",
  live_past_due: "Site live, payment past due",
  test_live: "Site live (test plan)",
  test_live_unreviewed: "Site live (test plan), awaiting your review",
  awaiting_review: "Awaiting your review",
  private_preview: "Private preview",
  public_preview: "Preview, not yet yours",
  offline: "Not live",
};

/** Issue #41: who approves listing follows the switch, so the three notes change in the same commit that turns it on. */
const LIVE_NOTES = PUBLIC_SITES_INDEXABLE
  ? {
      paid_live: "Anyone with the address can open your site, and your plan serves it. Search engines are told not to list it until you approve it.",
      live_unreviewed: "Anyone with the address can open your site. Search engines are told not to list it until you approve it. Look over the pages so we know they are right.",
      live_past_due: "Anyone with the address can open your site. If you approved it, search engines can still list it while we retry your payment. Update your card on Plan & domain.",
    }
  : {
      paid_live: "Anyone with the address can open your site, and your plan serves it. Search engines are told not to list it unless we have approved it for indexing.",
      live_unreviewed: "Anyone with the address can open your site. Search engines are told not to list it unless we have approved it for indexing. Look over the pages so we know they are right.",
      live_past_due: "Anyone with the address can open your site. Search engines are told not to list it unless we have approved it for indexing. Update your card on Plan & domain.",
    };

/** One plain sentence under the owner label. */
export const OWNER_SITE_NOTE: Readonly<Record<OwnerSiteStatus, string>> = {
  ...LIVE_NOTES,
  test_live: "Your site is public on a test plan.",
  test_live_unreviewed: "Your site is public on a test plan. Look over the pages so we know they are right.",
  awaiting_review: "Look over your pages. They go public when you confirm them.",
  private_preview: "Only people with your private link can see it.",
  public_preview: "This preview is public with a notice that you have not reviewed it.",
  offline: "Visitors cannot see your site right now.",
};

/**
 * `plan` is the subscription state and `live` its own mode flag: "Paid" is
 * said only on an active plan whose record says live money (INV-28, sprint hh
 * ruling). A past-due plan is still served, so the site is live, but it is
 * not paid; a TEST plan's site is live on a test plan. Omitted, an active
 * live plan is assumed for `customer_live`.
 */
export function ownerSiteStatusOf(
  site: Pick<SiteStanding, "visibility">,
  pages: PagesApproval | null,
  plan?: SubscriptionState,
  live?: boolean | null,
): OwnerSiteStatus {
  switch (site.visibility) {
    case "customer_live":
      if (plan !== undefined && plan !== "active") return "live_past_due";
      if (live === false) return pages === "awaiting_review" ? "test_live_unreviewed" : "test_live";
      return pages === "awaiting_review" ? "live_unreviewed" : "paid_live";
    case "private_draft":
      return pages === "awaiting_review" ? "awaiting_review" : "private_preview";
    case "outreach":
      return "public_preview";
    case "offline":
      return "offline";
  }
}
