import { describe, expect, it } from "vitest";
import { tierById } from "@/lib/providers/billing";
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
      replyTo: "help@customerready.example",
      template: "magic_link",
      data: { businessName: "Alpha", linkUrl: "https://app.example/auth/abc", expiresAt: new Date(), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/auth/abc"}` },
    };
    const receipt: EmailMessage = {
      to: "owner@example.com",
      replyTo: "help@customerready.example",
      template: "receipt",
      data: {
        tenantSlug: "woodward-plumbing",
        tierName: "Growth",
        amountUsd: tierById("growth").priceUsd,
        paidAt: new Date(),
        nextChargeAt: null,
        subject: "Your CustomerReady receipt",
        text: "Thanks. Here's your receipt.",
        test: true,
      },
    };
    const canceled: EmailMessage = {
      to: "owner@example.com",
      replyTo: "help@customerready.example",
      template: "subscription_canceled",
      data: {
        businessName: "Woodward Plumbing",
        tenantSlug: "woodward-plumbing",
        tierName: "Growth",
        canceledAt: new Date(),
        timing: "immediately",
        endsAt: new Date(),
        subject: "Your CustomerReady plan is canceled",
        text: "Hi,",
        test: true,
      },
    };
    expect([magicLink, receipt, canceled].map((m) => m.template)).toEqual([
      "magic_link",
      "receipt",
      "subscription_canceled",
    ]);
  });

  it("every human-facing template requires a reply-to, the sign-in link and the receipt included (issue #83)", () => {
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
    // @ts-expect-error since issue #83 a magic link without replyTo does not typecheck.
    const stray: EmailMessage = { to: "owner@example.com", template: "magic_link", data: { businessName: "Alpha", linkUrl: "u", expiresAt: new Date(), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"u"}` } };
    // @ts-expect-error no photo, media id or storage path rides in a photo email's data.
    const withPhoto: EmailMessage = { ...up, data: { ...up.data, mediaId: "m" } };
    expect([link, up, noReplyTo, stray, withPhoto]).toHaveLength(5);
    expect(requiresReplyTo("photo_link")).toBe(true);
    expect(requiresReplyTo("photos_up")).toBe(true);
    expect(requiresReplyTo("magic_link")).toBe(true);
    expect(requiresReplyTo("receipt")).toBe(true);
    expect(requiresReplyTo("lead_received")).toBe(true);
    // The internal ops alert is the one template with no reply-to.
    expect(requiresReplyTo("ops_alert")).toBe(false);
    // The customer's own cancel notice tells him to reply (INV-28 ruling 2026-09-27 item 6).
    expect(requiresReplyTo("subscription_canceled")).toBe(true);
  });

  it("the G1 site notice and the two operator lifecycle notices require a reply-to and carry payload copy", () => {
    const rebuilt: EmailMessage = {
      to: "owner@example.com",
      replyTo: "help@customerready.example",
      template: "site_rebuilt",
      data: { businessName: "Alpha", siteUrl: "https://alpha.customerready.app/", subject: "S", text: "T" },
    };
    const paused: EmailMessage = {
      to: "owner@example.com",
      replyTo: "help@customerready.example",
      template: "subscription_paused_by_operator",
      data: {
        businessName: "Alpha",
        tierName: "Growth",
        reason: "customer_request",
        pausedAt: new Date(),
        resumesAt: null,
        site: "offline_while_paused",
        subject: "S",
        text: "T",
        test: true,
      },
    };
    const canceled: EmailMessage = {
      to: "owner@example.com",
      replyTo: "help@customerready.example",
      template: "subscription_canceled_by_operator",
      data: {
        businessName: "Alpha",
        tierName: "Growth",
        reason: "customer_request",
        canceledAt: new Date(),
        timing: "at_period_end",
        endsAt: new Date(),
        site: { case: "stays_up_until", until: new Date() },
        subject: "S",
        text: "T",
        test: true,
      },
    };
    // @ts-expect-error the G1 notice without a reply-to does not typecheck (ADR-0023 decision 5).
    const noReplyTo: EmailMessage = { to: "owner@example.com", template: "site_rebuilt", data: rebuilt.data };
    const pausedData = (paused as Extract<EmailMessage, { template: "subscription_paused_by_operator" }>).data;
    const canceledData = (canceled as Extract<EmailMessage, { template: "subscription_canceled_by_operator" }>).data;
    const noCopy: EmailMessage = {
      ...paused,
      template: "subscription_paused_by_operator",
      // @ts-expect-error a lifecycle notice carries its words; it cannot be sent without them.
      data: { ...pausedData, subject: undefined },
    };
    // @ts-expect-error a cancel timing is one of the two the billing provider knows.
    const badTiming: EmailMessage = { ...canceled, template: "subscription_canceled_by_operator", data: { ...canceledData, timing: "whenever" } };
    // @ts-expect-error an operator's reason is a code from the closed list, never free text.
    const freeText: EmailMessage = { ...canceled, template: "subscription_canceled_by_operator", data: { ...canceledData, reason: "they asked nicely" } };
    // @ts-expect-error a site that stays up says until when.
    const noUntil: EmailMessage = { ...canceled, template: "subscription_canceled_by_operator", data: { ...canceledData, site: { case: "stays_up_until" } } };
    // The approved branch that is true today (INV-28 ruling 2026-09-27 item 3).
    const siteUp: EmailMessage = { ...canceled, template: "subscription_canceled_by_operator", data: { ...canceledData, site: { case: "up" } } };
    // @ts-expect-error the offline pause branch was not approved: a pause keeps the site up (item 2).
    const pausedOffline: EmailMessage = { ...paused, template: "subscription_paused_by_operator", data: { ...pausedData, site: "offline" } };
    expect([rebuilt, paused, canceled, noReplyTo, noCopy, badTiming, freeText, noUntil, siteUp, pausedOffline]).toHaveLength(10);
    for (const name of ["site_rebuilt", "subscription_paused_by_operator", "subscription_canceled_by_operator"]) expect(requiresReplyTo(name), name).toBe(true);
  });

  it("isSingleAddress takes one plain address and nothing a header could be built from", () => {
    expect(isSingleAddress("photos@northlight.example")).toBe(true);
    for (const bad of ["", "photos", "a@b", "A <a@b.example>", "a@b.example, c@d.example", "a@b.example\r\nBcc: x@y.example", "a @b.example", 7, null]) {
      expect(isSingleAddress(bad), String(bad)).toBe(false);
    }
  });

  it("the stock_photo_removed notice requires a reply-to and carries only its approved fields and closed codes", () => {
    const removed: EmailMessage = {
      to: "owner@example.com",
      replyTo: "help@customerready.example",
      template: "stock_photo_removed",
      data: {
        tenantSlug: "alpha",
        stockPhotoId: "3f2b6a0e-9c1d-4e7a-8b5f-0a1b2c3d4e5f",
        positionId: "te-home-faq",
        reason: "rights_request",
        withdrawnAt: new Date(),
        businessName: "Alpha",
        siteUrl: "https://alpha.customerready.app/",
        plan: false,
        subject: "S",
        text: "T",
      },
    };
    const data = (removed as Extract<EmailMessage, { template: "stock_photo_removed" }>).data;
    // @ts-expect-error the notice without a reply-to does not typecheck (NORTHLIGHT_REPLY_TO, INV-29 ruling 2026-09-28).
    const noReplyTo: EmailMessage = { to: "owner@example.com", template: "stock_photo_removed", data };
    // @ts-expect-error a reason is one of the three closed codes, never free text (SR1).
    const freeText: EmailMessage = { ...removed, template: "stock_photo_removed", data: { ...data, reason: "the owner asked" } };
    // @ts-expect-error the replaced outcome is struck: no outcome field exists.
    const outcome: EmailMessage = { ...removed, template: "stock_photo_removed", data: { ...data, outcome: "replaced" } };
    // @ts-expect-error nothing from the photo record rides in the payload.
    const alt: EmailMessage = { ...removed, template: "stock_photo_removed", data: { ...data, alt: "roof at dusk" } };
    // @ts-expect-error a position outside the approved five does not typecheck.
    const hero: EmailMessage = { ...removed, template: "stock_photo_removed", data: { ...data, positionId: "te-home-hero" } };
    expect([removed, noReplyTo, freeText, outcome, alt, hero]).toHaveLength(6);
    expect(requiresReplyTo("stock_photo_removed")).toBe(true);
  });

  it("isEmailTemplateName recognizes the names and rejects everything else at runtime", () => {
    for (const name of [
      "magic_link",
      "receipt",
      "subscription_canceled",
      "photo_link",
      "photos_up",
      "site_rebuilt",
      "subscription_paused_by_operator",
      "subscription_canceled_by_operator",
      "stock_photo_removed",
      "lead_received",
      "shop_order_paid",
      "gbp_profile_changed",
      "review_reply_posted",
      "review_reply_unconfirmed",
      "ops_alert",
    ]) {
      expect(isEmailTemplateName(name), name).toBe(true);
    }
    expect(isEmailTemplateName("subscription_resumed")).toBe(false);
    expect(isEmailTemplateName("subscription_paused")).toBe(false);
    expect(isEmailTemplateName("preview_invite")).toBe(false);
    expect(isEmailTemplateName("cold_outreach")).toBe(false);
    expect(isEmailTemplateName("stock_photo_replaced")).toBe(false);
    expect(isEmailTemplateName("")).toBe(false);
  });
});
