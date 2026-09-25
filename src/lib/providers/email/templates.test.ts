import { describe, expect, it } from "vitest";
import { isEmailTemplateName, isSingleAddress, requiresReplyTo, type EmailMessage } from "./templates";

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

  it("the two photo emails require a reply-to, and no other template accepts one", () => {
    const link: EmailMessage = {
      to: "owner@example.com",
      replyTo: "photos@northlight.example",
      template: "photo_link",
      data: { businessName: "Alpha", linkUrl: "https://app.example/u/abc", subject: "Photos for your site", text: "Hi" },
    };
    const up: EmailMessage = {
      to: "owner@example.com",
      replyTo: "photos@northlight.example",
      template: "photos_up",
      data: { businessName: "Alpha", siteUrl: "https://alpha.example/?k=x", added: 1, removed: 0, subject: "Up", text: "Hi" },
    };
    // @ts-expect-error a photo_link without replyTo does not typecheck (U2).
    const noReplyTo: EmailMessage = { to: "owner@example.com", template: "photo_link", data: link.data };
    // @ts-expect-error a magic link carries no replyTo.
    const stray: EmailMessage = { to: "owner@example.com", replyTo: "x@y.example", template: "magic_link", data: { linkUrl: "u", expiresAt: new Date() } };
    // @ts-expect-error no photo, media id or storage path rides in a photo email's data.
    const withPhoto: EmailMessage = { ...up, data: { ...up.data, mediaId: "m" } };
    expect([link, up, noReplyTo, stray, withPhoto]).toHaveLength(5);
    expect(requiresReplyTo("photo_link")).toBe(true);
    expect(requiresReplyTo("photos_up")).toBe(true);
    expect(requiresReplyTo("magic_link")).toBe(false);
    expect(requiresReplyTo("receipt")).toBe(false);
  });

  it("isSingleAddress takes one plain address and nothing a header could be built from", () => {
    expect(isSingleAddress("photos@northlight.example")).toBe(true);
    for (const bad of ["", "photos", "a@b", "A <a@b.example>", "a@b.example, c@d.example", "a@b.example\r\nBcc: x@y.example", "a @b.example", 7, null]) {
      expect(isSingleAddress(bad), String(bad)).toBe(false);
    }
  });

  it("isEmailTemplateName recognizes the five names and rejects everything else at runtime", () => {
    expect(isEmailTemplateName("magic_link")).toBe(true);
    expect(isEmailTemplateName("receipt")).toBe(true);
    expect(isEmailTemplateName("subscription_canceled")).toBe(true);
    expect(isEmailTemplateName("photo_link")).toBe(true);
    expect(isEmailTemplateName("photos_up")).toBe(true);
    expect(isEmailTemplateName("preview_invite")).toBe(false);
    expect(isEmailTemplateName("cold_outreach")).toBe(false);
    expect(isEmailTemplateName("")).toBe(false);
  });
});
