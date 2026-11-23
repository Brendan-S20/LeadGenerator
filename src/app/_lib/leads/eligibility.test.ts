import { describe, expect, it } from "vitest";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { inMemoryLeadStore } from "./store";
import { leadFormState, p10MatchesSender, type LeadEligibilityDeps } from "./eligibility";
import { leadFieldsFor } from "./fields";

/**
 * ADR-0028 decision 2 and LF5: a form is live only on a paid, published site,
 * decided per request. Every other state is inert, and each is pinned here.
 */

const SECRET = "k".repeat(40);
const SMTP = {
  NORTHLIGHT_SMTP_HOST: "smtp.gmail.com",
  NORTHLIGHT_SMTP_PORT: "465",
  NORTHLIGHT_SMTP_USER: "notices@customerready.app",
  NORTHLIGHT_SMTP_PASS: "app-password-here",
  NORTHLIGHT_SMTP_FROM: "notices@customerready.app",
};
const ON = { LEAD_FORM_ENABLED: "true", LEAD_FORM_SECRET: SECRET, ...SMTP };

function paid(slug: string, patch: Partial<SubscriptionRecord> = {}): SubscriptionRecord {
  return {
    ...emptySubscription(slug),
    state: "active",
    live: true,
    ownerEmail: "owner@example.com",
    publishedAt: "2026-09-30T00:00:00.000Z",
    ...patch,
  };
}

function deps(patch: Partial<LeadEligibilityDeps> = {}): LeadEligibilityDeps {
  return {
    env: ON,
    captureLive: true,
    noticeReady: () => true,
    surface: "public",
    subscription: async (slug) => paid(slug),
    tenant: async () => ({ status: "live", publishedAt: "2026-09-30T00:00:00.000Z" }),
    servedPack: async () => "trades_replacement",
    practiceArea: async () => undefined,
    fieldsFor: (pack, practiceArea) => leadFieldsFor(pack, practiceArea === undefined ? {} : { practiceArea }),
    store: () => inMemoryLeadStore(),
    ...patch,
  };
}

const reason = async (d: LeadEligibilityDeps, slug = "vandenberg-roofing") => {
  const s = await leadFormState(slug, d);
  return s.live ? "live" : s.reason;
};

describe("leadFormState (ADR-0028 decision 2, LF5)", () => {
  it("is live only when every condition holds", async () => {
    expect(await reason(deps())).toBe("live");
  });

  it("LL2-S1: without the code constant, every environment value set is still disabled", async () => {
    expect(await reason(deps({ captureLive: false }))).toBe("disabled");
  });

  it("the switch: LEAD_FORM_ENABLED exactly true, and a secret of 32 or more characters", async () => {
    expect(await reason(deps({ env: { ...ON, LEAD_FORM_ENABLED: undefined } }))).toBe("disabled");
    expect(await reason(deps({ env: { ...ON, LEAD_FORM_ENABLED: "1" } }))).toBe("disabled");
    expect(await reason(deps({ env: { ...ON, LEAD_FORM_SECRET: undefined } }))).toBe("disabled");
    expect(await reason(deps({ env: { ...ON, LEAD_FORM_SECRET: "short" } }))).toBe("disabled");
  });

  it("a preview never collects, whatever the tenant's state (INV-10)", async () => {
    expect(await reason(deps({ surface: "preview" }))).toBe("preview");
  });

  it("a sample never collects (SG6)", async () => {
    expect(await reason(deps(), "wendlecote-plumbing")).toBe("sample");
  });

  it("no live transactional sender means no live form: storage is not delivery", async () => {
    expect(await reason(deps({ env: { LEAD_FORM_ENABLED: "true", LEAD_FORM_SECRET: SECRET } }))).toBe("no_sender");
  });

  it("the sender follows TRANSACTIONAL_EMAIL_PROVIDER (issue #83): Resend with a key counts, the key alone does not", async () => {
    const base = { LEAD_FORM_ENABLED: "true", LEAD_FORM_SECRET: SECRET };
    const key = "re_test_fake_key_not_real_0000";
    expect(await reason(deps({ env: { ...base, RESEND_API_KEY: key } }))).toBe("no_sender");
    expect(await reason(deps({ env: { ...base, TRANSACTIONAL_EMAIL_PROVIDER: "resend" } }))).toBe("no_sender");
    // The Resend flip (issue #83): P10 now names Resend, so Resend with a key is a live sender.
    expect(await reason(deps({ env: { ...base, TRANSACTIONAL_EMAIL_PROVIDER: "resend", RESEND_API_KEY: key } }))).not.toBe("no_sender");
    expect(await reason(deps({ env: { ...base, TRANSACTIONAL_EMAIL_PROVIDER: "smtp", RESEND_API_KEY: key } }))).toBe("no_sender");
  });

  it("P10 must name the sender that actually emails the request (PV4)", () => {
    // From the Resend flip (issue #83) the live P10 names Resend: SMTP would make it untrue.
    expect(p10MatchesSender("smtp")).toBe(false);
    expect(p10MatchesSender("resend")).toBe(true);
    expect(p10MatchesSender("resend", "These companies handle it for CustomerReady: Resend sends the email, Supabase stores it, and Vercel hosts the site.")).toBe(true);
    expect(p10MatchesSender("smtp", "These companies handle it for CustomerReady: Resend sends the email, Supabase stores it, and Vercel hosts the site.")).toBe(false);
  });

  it("a privacy notice that cannot render (no proven PV1 inbox, no effective date) means no live form", async () => {
    expect(await reason(deps({ noticeReady: () => false }))).toBe("no_notice");
    // The switching commit (issue #259) dated the notice, so production's own check now passes.
    const { noticeReady: _n, ...production } = deps();
    expect(await reason(production)).toBe("live");
  });

  it("a store without the owner's request list means no live form: the email's list line must be true (no_owner_list)", async () => {
    const full = inMemoryLeadStore();
    const { listForTenant: _l, deleteForTenant: _d, setNotRequest: _n, deleteForRequester: _r, ...noOwnerList } = full;
    expect(await reason(deps({ store: () => noOwnerList }))).toBe("no_owner_list");
    // A store without delivery is still no_store, checked first.
    const { insertReturningId: _i, getForDelivery: _g, listUndelivered: _u, recordAttempt: _a, unnotifiedSummary: _s, ...noDelivery } = full;
    expect(await reason(deps({ store: () => noDelivery }))).toBe("no_store");
  });

  it("no lead store (the Db.siteLeads join point) means no live form", async () => {
    expect(await reason(deps({ store: () => null }))).toBe("no_store");
  });

  it("claimed but unpaid, past_due, canceled, test mode, never published: all inert", async () => {
    expect(await reason(deps({ subscription: async (s) => paid(s, { state: "claimed", live: null, publishedAt: null }) }))).toBe("not_paid");
    expect(await reason(deps({ subscription: async (s) => paid(s, { state: "past_due" }) }))).toBe("not_paid");
    expect(await reason(deps({ subscription: async (s) => paid(s, { state: "canceled" }) }))).toBe("not_paid");
    expect(await reason(deps({ subscription: async (s) => paid(s, { live: false }) }))).toBe("test_mode");
    expect(await reason(deps({ subscription: async (s) => paid(s, { live: null }) }))).toBe("test_mode");
    expect(await reason(deps({ subscription: async (s) => paid(s, { publishedAt: null }) }))).toBe("unpublished");
  });

  it("the tenant row must be live with published_at set", async () => {
    for (const status of ["preview", "publishing", "paused", "offboarding", "closed"] as const) {
      expect(await reason(deps({ tenant: async () => ({ status, publishedAt: "2026-09-30T00:00:00.000Z" }) })), status).toBe("not_live");
    }
    expect(await reason(deps({ tenant: async () => ({ status: "live", publishedAt: null }) }))).toBe("not_live");
    expect(await reason(deps({ tenant: async () => null }))).toBe("not_live");
  });

  it("a pack with no form for this record is inert: medical_dental, and professional_b2b held or without an area (LF4)", async () => {
    expect(await reason(deps({ servedPack: async () => "medical_dental" }))).toBe("no_form");
    expect(await reason(deps({ servedPack: async () => null }))).toBe("no_form");
    const b2b = (practiceArea: LeadEligibilityDeps["practiceArea"]) => deps({ servedPack: async () => "professional_b2b", practiceArea });
    expect(await reason(b2b(async () => undefined))).toBe("no_form");
    for (const area of ["law", "insurance", "financial_advice"] as const) expect(await reason(b2b(async () => area)), area).toBe("no_form");
    for (const area of ["accounting", "bookkeeping", "consulting"] as const) expect(await reason(b2b(async () => area)), area).toBe("live");
  });

  it("any read that throws is inert, never live", async () => {
    expect(await reason(deps({ subscription: async () => { throw new Error("db down"); } }))).toBe("error");
  });

  it("with the switch off, nothing is read at all", async () => {
    let reads = 0;
    const counting = deps({
      env: {},
      subscription: async (s) => { reads += 1; return paid(s); },
      tenant: async () => { reads += 1; return null; },
      servedPack: async () => { reads += 1; return null; },
      store: () => { reads += 1; return null; },
    });
    expect(await reason(counting)).toBe("disabled");
    expect(await reason({ ...counting, env: ON, surface: "preview" })).toBe("preview");
    expect(reads).toBe(0);
  });
});
