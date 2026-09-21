import { describe, expect, it } from "vitest";
import { isEmailTemplateName, type EmailMessage } from "./templates";

describe("EmailMessage template union", () => {
  it("is closed at the type level: an unknown template does not typecheck", () => {
    // @ts-expect-error "cold_outreach" is not a member of the transactional template union. INV-8.
    const bad: EmailMessage = { to: "a@b.com", template: "cold_outreach", data: {} };
    expect(bad).toBeDefined();
  });

  it("accepts every real template with its own data shape", () => {
    const magicLink: EmailMessage = {
      to: "owner@example.com",
      template: "magic_link",
      data: { linkUrl: "https://app.example/auth/abc", expiresAt: new Date() },
    };
    const receipt: EmailMessage = {
      to: "owner@example.com",
      template: "receipt",
      data: {
        tenantSlug: "woodward-plumbing",
        tierName: "Growth",
        amountUsd: 299,
        periodStart: new Date(),
        gbpDisclosure: "Your Google Business Profile is free to create and manage yourself.",
        test: true,
      },
    };
    const canceled: EmailMessage = {
      to: "owner@example.com",
      template: "subscription_canceled",
      data: { tenantSlug: "woodward-plumbing", tierName: "Growth", effectiveAt: new Date(), test: true },
    };
    expect([magicLink, receipt, canceled].map((m) => m.template)).toEqual([
      "magic_link",
      "receipt",
      "subscription_canceled",
    ]);
  });

  it("isEmailTemplateName recognizes the three names and rejects everything else at runtime", () => {
    expect(isEmailTemplateName("magic_link")).toBe(true);
    expect(isEmailTemplateName("receipt")).toBe(true);
    expect(isEmailTemplateName("subscription_canceled")).toBe(true);
    expect(isEmailTemplateName("cold_outreach")).toBe(false);
    expect(isEmailTemplateName("")).toBe(false);
  });
});
