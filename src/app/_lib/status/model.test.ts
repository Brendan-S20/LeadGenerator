import { describe, expect, it } from "vitest";
import { SUBSCRIPTION_STATES, type SubscriptionState } from "@/app/_lib/billing/state";
import { TENANT_STATUS_SET } from "@/lib/providers/db/rules";
import type { TenantStatus } from "@/lib/providers/db/types";
import { OUTREACH_RESULT } from "@/app/_lib/publish/outreach";
import {
  approvalOf,
  billingLabel,
  billingOf,
  CUSTOMER_STAGES,
  customerStageOf,
  factsLabel,
  OUTREACH_PUBLISH_RESULT,
  pagesLabel,
  siteLabel,
  siteStandingOf,
  SITE_VISIBILITY_NOTE,
  stageLabel,
  statusOf,
  workLabel,
  type FactsGateKind,
  type GenerationKind,
  type PagesReviewKind,
  type RecordKind,
  type StoredStates,
} from "./model";

/**
 * Issue #168: one case for every stored state the mapping reads, and the
 * two rules it must hold: payment is never inferred from publication, and
 * business approval is never inferred from generation.
 */

const AT = "2026-11-01T12:00:00.000Z";

function stored(overrides: Partial<StoredStates> = {}): StoredStates {
  return {
    record: "record",
    generation: "ready",
    tenantStatus: "preview",
    publishedAt: null,
    lastPublishResult: null,
    lastUnpublishResult: null,
    subscriptionState: "none",
    subscriptionLive: null,
    facts: null,
    pagesReview: null,
    ...overrides,
  };
}

const TENANT_STATUSES = [...TENANT_STATUS_SET] as TenantStatus[];

describe("siteStandingOf: every tenants.status", () => {
  it("covers each status the database allows, plus no record", () => {
    expect(TENANT_STATUSES.sort()).toEqual(["closed", "live", "offboarding", "paused", "preview", "publishing"]);
    expect(siteStandingOf(stored({ tenantStatus: null })).visibility).toBe("private_draft");
    expect(siteStandingOf(stored({ tenantStatus: "preview" })).visibility).toBe("private_draft");
    expect(siteStandingOf(stored({ tenantStatus: "publishing" }))).toMatchObject({ visibility: "offline", cause: "publish did not finish" });
    expect(siteStandingOf(stored({ tenantStatus: "paused", publishedAt: AT }))).toMatchObject({ visibility: "offline", cause: "paused" });
    expect(siteStandingOf(stored({ tenantStatus: "offboarding", publishedAt: AT }))).toMatchObject({ visibility: "offline", cause: "offboarding" });
    expect(siteStandingOf(stored({ tenantStatus: "closed", publishedAt: AT }))).toMatchObject({ visibility: "offline", cause: "closed" });
  });

  it("live splits into outreach (public, unpaid), customer live (paid plan serves) and offline (plan no longer serves)", () => {
    expect(OUTREACH_PUBLISH_RESULT).toBe(OUTREACH_RESULT);
    const live = (s: SubscriptionState, live: boolean | null, lastPublishResult: string | null = null) =>
      siteStandingOf(stored({ tenantStatus: "live", publishedAt: AT, subscriptionState: s, subscriptionLive: live, lastPublishResult }));
    expect(live("none", null, OUTREACH_RESULT)).toEqual({ visibility: "outreach", cause: "not bought", publishedAt: AT });
    expect(live("claimed", null, OUTREACH_RESULT).visibility).toBe("outreach");
    expect(live("none", null)).toMatchObject({ visibility: "offline", cause: "not served: plan none" });
    expect(live("claimed", null)).toMatchObject({ visibility: "offline", cause: "not served: plan claimed" });
    expect(live("active", false)).toEqual({ visibility: "customer_live", cause: null, publishedAt: AT });
    expect(live("active", true).visibility).toBe("customer_live");
    expect(live("past_due", false).visibility).toBe("customer_live");
    expect(live("active", null)).toMatchObject({ visibility: "offline", cause: "not served: plan mode unknown" });
    expect(live("canceled", false)).toMatchObject({ visibility: "offline", cause: "not served: plan canceled" });
    expect(live("canceled", false, OUTREACH_RESULT).visibility).toBe("offline");
    expect(siteStandingOf(stored({ tenantStatus: "live", publishedAt: null, subscriptionState: "active", subscriptionLive: false }))).toMatchObject({
      visibility: "offline",
      cause: "no publish date",
    });
  });

  it("names every unpublish result as the offline cause", () => {
    const paused = (r: string | null) => siteStandingOf(stored({ tenantStatus: "paused", publishedAt: AT, lastUnpublishResult: r })).cause;
    expect(paused("paused")).toBe("paused");
    expect(paused("operator_hold")).toBe("operator hold");
    expect(paused("owner_takedown_request")).toBe("take-down request");
    expect(paused("canceled")).toBe("plan canceled");
    expect(paused("something_new")).toBe("paused");
    const off = (r: string | null) => siteStandingOf(stored({ tenantStatus: "offboarding", publishedAt: AT, lastUnpublishResult: r })).cause;
    expect(off("canceled")).toBe("plan canceled");
    expect(off("offboarding")).toBe("offboarding");
    expect(off(null)).toBe("offboarding");
  });
});

describe("billingOf: every subscriptions.state and live flag", () => {
  it("maps each state the state machine knows", () => {
    expect([...SUBSCRIPTION_STATES].sort()).toEqual(["active", "canceled", "claimed", "none", "past_due"]);
    expect(billingOf(stored({ subscriptionState: "none" }))).toEqual({ status: "no_plan", test: false, mode: null, paused: false });
    expect(billingOf(stored({ subscriptionState: "claimed" }))).toMatchObject({ status: "checkout_pending", mode: null });
    expect(billingOf(stored({ subscriptionState: "active", subscriptionLive: false }))).toMatchObject({ status: "active", test: true, mode: "test" });
    expect(billingOf(stored({ subscriptionState: "active", subscriptionLive: true }))).toMatchObject({ status: "active", test: false, mode: "live" });
    expect(billingOf(stored({ subscriptionState: "active", subscriptionLive: null }))).toMatchObject({ status: "active", test: false, mode: null });
    expect(billingOf(stored({ subscriptionState: "past_due", subscriptionLive: true }))).toMatchObject({ status: "past_due", mode: "live" });
    expect(billingOf(stored({ subscriptionState: "canceled", subscriptionLive: false }))).toMatchObject({ status: "canceled", test: true });
  });

  it("marks Test from the record's receipts too, never from the environment", () => {
    expect(billingOf(stored({ subscriptionState: "active", subscriptionLive: null, testReceipts: true })).test).toBe(true);
    expect(billingLabel({ status: "active", test: true, paused: false })).toBe("Active (Test)");
    expect(billingLabel({ status: "past_due", test: false, paused: false })).toBe("Past due");
    expect(billingLabel({ status: "active", test: true, paused: true })).toBe("Active, collection paused (Test)");
  });

  it("reads an operator pause from the tenant status on an active plan only; a hold or take-down is the site, not the plan", () => {
    expect(billingOf(stored({ subscriptionState: "active", subscriptionLive: false, tenantStatus: "paused" })).paused).toBe(true);
    expect(billingOf(stored({ subscriptionState: "active", subscriptionLive: false, tenantStatus: "paused", lastUnpublishResult: "paused" })).paused).toBe(true);
    expect(billingOf(stored({ subscriptionState: "active", subscriptionLive: false, tenantStatus: "paused", lastUnpublishResult: "operator_hold" })).paused).toBe(false);
    expect(billingOf(stored({ subscriptionState: "none", tenantStatus: "paused" })).paused).toBe(false);
  });

  it("never infers payment from publication", () => {
    const published = stored({ tenantStatus: "live", publishedAt: AT, lastPublishResult: OUTREACH_RESULT, subscriptionState: "none" });
    expect(billingOf(published)).toMatchObject({ status: "no_plan", mode: null });
    expect(statusOf(published).site.visibility).toBe("outreach");
  });
});

describe("approvalOf: every confirm step kind and pages review kind", () => {
  it("maps the facts gate", () => {
    const kinds: Array<[FactsGateKind | null, "unconfirmed" | "confirmed" | null]> = [
      ["off", null],
      ["unavailable", null],
      ["held", "unconfirmed"],
      ["needs_confirmation", "unconfirmed"],
      ["confirmed", "confirmed"],
      [null, null],
    ];
    for (const [facts, expected] of kinds) expect(approvalOf(stored({ facts })).facts).toBe(expected);
    expect(factsLabel("confirmed")).toBe("Facts confirmed");
    expect(factsLabel("unconfirmed")).toBe("Facts unconfirmed");
    expect(factsLabel(null)).toBe("Facts not read");
  });

  it("maps the owner's pages review", () => {
    const kinds: Array<[PagesReviewKind | null, "awaiting_review" | "approved" | null]> = [
      ["none", "awaiting_review"],
      ["stale", "awaiting_review"],
      ["current", "approved"],
      [null, null],
    ];
    for (const [pagesReview, expected] of kinds) expect(approvalOf(stored({ pagesReview })).pages).toBe(expected);
    expect(pagesLabel("approved")).toBe("Pages approved");
    expect(pagesLabel("awaiting_review")).toBe("Pages awaiting review");
    expect(pagesLabel(null)).toBe("Pages not read");
  });

  it("never infers business approval from generation", () => {
    const ready = stored({ generation: "ready", facts: "needs_confirmation", pagesReview: "none" });
    expect(approvalOf(ready)).toEqual({ facts: "unconfirmed", pages: "awaiting_review" });
    expect(approvalOf(stored({ generation: "ready", facts: null, pagesReview: null }))).toEqual({ facts: null, pages: null });
  });
});

describe("customerStageOf: every record kind, generation state, plan state and facts kind", () => {
  it("covers each record kind", () => {
    const kinds: Array<[RecordKind, string]> = [
      ["request", "new_request"],
      ["crawl_only", "researching"],
      ["missing", "researching"],
      ["unreadable", "researching"],
      ["record", "draft_ready"],
    ];
    for (const [record, expected] of kinds) expect(customerStageOf(stored({ record }))).toBe(expected);
  });

  it("covers each generation state with no plan", () => {
    const kinds: Array<[GenerationKind, string]> = [
      ["none", "researching"],
      ["generating", "researching"],
      ["failed", "researching"],
      ["ready", "draft_ready"],
    ];
    for (const [generation, expected] of kinds) expect(customerStageOf(stored({ generation }))).toBe(expected);
  });

  it("covers each plan state", () => {
    expect(customerStageOf(stored({ subscriptionState: "none" }))).toBe("draft_ready");
    expect(customerStageOf(stored({ subscriptionState: "claimed" }))).toBe("awaiting_business_review");
    expect(customerStageOf(stored({ subscriptionState: "active" }))).toBe("active_customer");
    expect(customerStageOf(stored({ subscriptionState: "past_due" }))).toBe("active_customer");
    expect(customerStageOf(stored({ subscriptionState: "canceled" }))).toBe("paused_or_canceled");
    expect(customerStageOf(stored({ subscriptionState: "active", tenantStatus: "paused" }))).toBe("paused_or_canceled");
    expect(customerStageOf(stored({ subscriptionState: "active", tenantStatus: "paused", lastUnpublishResult: "operator_hold" }))).toBe("active_customer");
  });

  it("a claimed business is ready to subscribe only once its facts are confirmed (or the step is off)", () => {
    const claimed = (facts: FactsGateKind | null) => customerStageOf(stored({ subscriptionState: "claimed", facts }));
    expect(claimed("confirmed")).toBe("ready_to_subscribe");
    expect(claimed("off")).toBe("ready_to_subscribe");
    expect(claimed("needs_confirmation")).toBe("awaiting_business_review");
    expect(claimed("held")).toBe("awaiting_business_review");
    expect(claimed("unavailable")).toBe("awaiting_business_review");
    expect(claimed(null)).toBe("awaiting_business_review");
  });

  it("an outreach publish does not move the stage: the business has not seen it", () => {
    expect(customerStageOf(stored({ tenantStatus: "live", publishedAt: AT, lastPublishResult: OUTREACH_RESULT }))).toBe("draft_ready");
  });

  it("every stage has a label", () => {
    for (const stage of CUSTOMER_STAGES) expect(stageLabel(stage)).toMatch(/^[A-Z]/);
  });
});

describe("statusOf", () => {
  it("an outreach site with no subscription never reads as live or paid, in any dimension", () => {
    const m = statusOf(stored({ tenantStatus: "live", publishedAt: AT, lastPublishResult: OUTREACH_RESULT, subscriptionState: "none", facts: null, pagesReview: "none" }));
    expect(m.site.visibility).toBe("outreach");
    expect(m.billing.status).toBe("no_plan");
    expect(m.stage).toBe("draft_ready");
    const words = [stageLabel(m.stage), siteLabel(m.site), SITE_VISIBILITY_NOTE[m.site.visibility] ?? "", m.site.cause ?? "", billingLabel(m.billing), pagesLabel(m.approval.pages)].join(" ");
    expect(words).not.toMatch(/\blive\b/i);
    expect(words).not.toMatch(/\bpaid\b/i);
    expect(words).toContain("Outreach site");
    expect(words).toContain("No plan");
  });

  it("a paid site the business has not reviewed says so beside the label instead of calling it approved", () => {
    const base = stored({ tenantStatus: "live", publishedAt: AT, subscriptionState: "active", subscriptionLive: false, facts: "confirmed" });
    expect(statusOf({ ...base, pagesReview: "current" }).site).toEqual({ visibility: "customer_live", cause: null, publishedAt: AT });
    expect(statusOf({ ...base, pagesReview: "none" }).site.cause).toBe("paid, but the business has not reviewed these pages");
    expect(statusOf({ ...base, pagesReview: null }).site.cause).toBeNull();
  });

  it("composes the four dimensions from one input", () => {
    const m = statusOf(stored({ tenantStatus: "live", publishedAt: AT, subscriptionState: "active", subscriptionLive: true, facts: "confirmed", pagesReview: "current" }));
    expect(m).toEqual({
      stage: "active_customer",
      site: { visibility: "customer_live", cause: null, publishedAt: AT },
      approval: { facts: "confirmed", pages: "approved" },
      billing: { status: "active", test: false, mode: "live", paused: false },
    });
  });
});

describe("workLabel", () => {
  it("states type, owner, due, priority and done, and calls a past due date late", () => {
    const now = new Date("2026-11-11T12:00:00.000Z");
    expect(workLabel({ type: "Change request", owner: "operator", due: "2026-11-10T09:00:00.000Z", priority: "now", done: false }, now)).toBe(
      "Change request: Operator, due 2026-11-10, late, now",
    );
    expect(workLabel({ type: "Fact confirmation", owner: "business", due: null, priority: "soon", done: true }, now)).toBe(
      "Fact confirmation: The business, no due date, soon, done",
    );
  });
});
