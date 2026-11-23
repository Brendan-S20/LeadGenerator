import { describe, expect, it } from "vitest";
import { ATTR_CAMPAIGN_FIELD, ATTR_SOURCE_FIELD, FUNNEL_EVENTS, attributionFrom, attributionFromForm, cleanTag } from "./funnel";
import { internalTenant } from "./server";

describe("funnel event names", () => {
  it("are the fixed seven, so the funnel reads the same over time", () => {
    expect(FUNNEL_EVENTS).toEqual(["start_view", "intake_submitted", "fact_confirm_view", "fact_confirmed", "checkout_started", "checkout_completed", "preview_sent"]);
  });
});

describe("cleanTag", () => {
  it("keeps a campaign slug, lowercased", () => {
    expect(cleanTag("Spring_Promo-2026", "(none)")).toBe("spring_promo-2026");
    expect(cleanTag("google/cpc", "(direct)")).toBe("google/cpc");
  });
  it("drops anything that could be an email or a phone number", () => {
    expect(cleanTag("jane@example.com", "(none)")).toBe("(redacted)");
    expect(cleanTag("(313) 555-0142", "(none)")).toBe("(redacted)");
    expect(cleanTag("+1 313 555 0142", "(none)")).toBe("(redacted)");
  });
  it("lets a date through", () => {
    expect(cleanTag("launch-2026-11-20", "(none)")).toBe("launch-2026-11-20");
  });
  it("caps the length and falls back on empty", () => {
    expect(cleanTag("x".repeat(300), "(none)")).toHaveLength(64);
    expect(cleanTag("", "(none)")).toBe("(none)");
    expect(cleanTag("   ", "(none)")).toBe("(none)");
    expect(cleanTag(null, "(none)")).toBe("(none)");
  });
});

describe("attributionFrom", () => {
  const own = "customerready.app";
  it("reads UTM source, medium and campaign", () => {
    expect(attributionFrom("?utm_source=Facebook&utm_medium=paid&utm_campaign=roofers-nov", "", own)).toEqual({ campaign: "roofers-nov", source: "facebook/paid" });
  });
  it("falls back to the referring host, then direct", () => {
    expect(attributionFrom("", "https://www.google.com/search?q=x", own)).toEqual({ campaign: "(none)", source: "google.com" });
    expect(attributionFrom("", "", own)).toEqual({ campaign: "(none)", source: "(direct)" });
  });
  it("treats its own host as direct", () => {
    expect(attributionFrom("", "https://customerready.app/samples", own).source).toBe("(direct)");
    expect(attributionFrom("", "https://www.customerready.app/", own).source).toBe("(direct)");
  });
  it("survives a malformed referrer", () => {
    expect(attributionFrom("", "not a url", own).source).toBe("(direct)");
  });
});

describe("attributionFromForm", () => {
  it("cleans what the browser posted", () => {
    const form = new FormData();
    form.set(ATTR_CAMPAIGN_FIELD, "a@b.co");
    form.set(ATTR_SOURCE_FIELD, "Google/CPC");
    expect(attributionFromForm(form)).toEqual({ campaign: "(redacted)", source: "google/cpc" });
    expect(attributionFromForm(new FormData())).toEqual({ campaign: "(none)", source: "(direct)" });
  });
});

describe("internalTenant", () => {
  it("matches only listed slugs", () => {
    const env = { ANALYTICS_INTERNAL_TENANTS: " acme-test , demo " } as unknown as NodeJS.ProcessEnv;
    expect(internalTenant("acme-test", env)).toBe(true);
    expect(internalTenant("demo", env)).toBe(true);
    expect(internalTenant("real-roofing", env)).toBe(false);
    expect(internalTenant("x", {} as NodeJS.ProcessEnv)).toBe(false);
  });
});
