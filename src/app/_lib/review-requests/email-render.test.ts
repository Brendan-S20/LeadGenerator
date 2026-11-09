import { createHmac } from "node:crypto";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { composeOutbound, type ComposeDeps } from "@/lib/providers/outbound/compose";
import type { ReviewRequestData } from "@/lib/providers/outbound/templates";
import type { OutboundMessage } from "@/lib/providers/outbound/types";
import { expectGolden } from "../testing/golden";
import { reviewLinkFor } from "./link";

/**
 * Issue #65: the review request and reminder emails rendered end to end
 * through the real composer. The text part is pinned by golden files; the HTML
 * part is checked for content, since its styling is draft PR #148's. Every value is made up
 * (`.test` domains, a sample Place ID). No transport is involved: this
 * composes and compares, and nothing is sent.
 *
 * `UPDATE_GOLDEN=1 npx vitest run src/app/_lib/review-requests/email-render.test.ts`
 * rewrites the files after a deliberate copy change.
 */

const DIR = join(process.cwd(), "src/app/_lib/review-requests/__fixtures__");
const PLACE_ID = "ChIJN1t_tDeuEmsRUsoyG83frY4";
const PROFILE_LINK = "https://g.page/r/CabcDEF123456/review";

const deps: ComposeDeps = {
  unsubscribeToken: (email) => createHmac("sha256", "test-only-outbound-unsubscribe-secret").update(email).digest("base64url"),
  unsubscribeOrigin: "https://app.customerready.test",
  env: { OUTBOUND_POSTAL_ADDRESS: "The North, PO Box 4417, Grand Rapids, MI 49501" },
};

function data(reviewUrl: string): ReviewRequestData {
  return {
    customerName: "Pat Lee",
    businessName: "Woodward Plumbing",
    reviewUrl,
    businessAddress: "1200 Woodward Ave, Detroit, MI 48226",
    sender: { fromName: "Woodward Plumbing via CustomerReady", fromAddress: "reviews@send.customerready.test", replyTo: "owner@woodwardplumbing.test" },
  };
}

function asText(m: OutboundMessage): string {
  return [`To: ${m.to}`, `From: ${m.sender.fromName} <${m.sender.fromAddress}>`, `Reply-To: ${m.sender.replyTo}`, `Subject: ${m.subject}`, "", m.text].join("\n");
}

describe("review request emails render to their golden files (issue #65)", () => {
  const cases = [
    ["review_request", "place", reviewLinkFor(PLACE_ID)],
    ["review_reminder", "place", reviewLinkFor(PLACE_ID)],
    ["review_request", "profile", reviewLinkFor(PLACE_ID, PROFILE_LINK)],
  ] as const;

  it.each(cases)("%s with the %s link", async (template, source, link) => {
    expect(link).not.toBeNull();
    const m = await composeOutbound({ template, to: "pat@example.test", data: data(link!) }, deps);
    expectGolden(join(DIR, `${template}.${source}.txt`), asText(m));
    // The HTML's look belongs to the email styling work (draft PR #148), so it
    // is checked for content, not byte for byte: the same link, both postal
    // addresses and the unsubscribe link the text carries.
    for (const piece of [link!, "1200 Woodward Ave, Detroit, MI 48226", "The North, PO Box 4417, Grand Rapids, MI 49501"]) {
      expect(m.html).toContain(piece);
    }
    expect(m.html).toContain(m.footer.unsubscribeUrl.replace(/&/g, "&amp;"));
    expect(m.html).not.toMatch(/<script/i);
  });

  it("the connected profile's link wins over the Place ID, and a bad one falls back", () => {
    expect(reviewLinkFor(PLACE_ID, PROFILE_LINK)).toBe(PROFILE_LINK);
    expect(reviewLinkFor(PLACE_ID, "https://woodwardplumbing.test/feedback")).toBe(`https://search.google.com/local/writereview?placeid=${PLACE_ID}`);
    expect(reviewLinkFor(null, PROFILE_LINK)).toBe(PROFILE_LINK);
    expect(reviewLinkFor(null, "  ")).toBeNull();
  });

  it("the request and reminder differ only where the copy says they should", async () => {
    const link = reviewLinkFor(PLACE_ID)!;
    const request = await composeOutbound({ template: "review_request", to: "pat@example.test", data: data(link) }, deps);
    const reminder = await composeOutbound({ template: "review_reminder", to: "pat@example.test", data: data(link) }, deps);
    expect(reminder.subject).toBe(`Reminder: ${request.subject.charAt(0).toLowerCase()}${request.subject.slice(1)}`);
    for (const m of [request, reminder]) {
      expect(m.text).toContain(link);
      expect(m.text).toContain("1200 Woodward Ave, Detroit, MI 48226");
      expect(m.text).toContain("The North, PO Box 4417, Grand Rapids, MI 49501");
      expect(m.footer.unsubscribeUrl.startsWith("https://app.customerready.test/")).toBe(true);
      expect(m.text).not.toContain(String.fromCharCode(0x2014));
      expect(m.text).not.toMatch(/discount|gift|reward|5-star|happy with/i);
    }
  });
});
