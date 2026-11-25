/**
 * Issue #126: brand styling for outbound mail, look only.
 *
 * The text part, subject, sender, footer and headers are pinned in
 * `__snapshots__/branded-html.test.ts.snap`, written from base `main`
 * (1ccc1ad) BEFORE the HTML was restyled, so a pass proves they are
 * byte-identical to base. One deliberate change since: on 2026-11-09 the text
 * part gained the company footer block (`companyFooterText`) after the
 * unchanged legal footer, and the snapshot was rewritten for that alone.
 * Second deliberate change, 2026-11-11 (Brendan, issue #126): the company
 * block's closing line now reads exactly "a product of The North Consulting",
 * with the postal address on the next line; the snapshot was rewritten for
 * those two lines alone.
 */

import { createHmac } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { composeOutbound, type ComposeDeps } from "./compose";
import type { OutboundTemplateInput, ReviewRequestData } from "./templates";

const ADDRESS = "The North, PO Box 4417, Grand Rapids, MI 49501";
const hmac = (email: string) => createHmac("sha256", "test-only-outbound-unsubscribe-secret").update(email).digest("base64url");
const deps: ComposeDeps = { unsubscribeToken: hmac, unsubscribeOrigin: "https://app.customerready.test", env: { OUTBOUND_POSTAL_ADDRESS: ADDRESS } };

function reviewData(over: Partial<ReviewRequestData> = {}): ReviewRequestData {
  return {
    customerName: "Pat Lee",
    businessName: "Woodward Plumbing & Sons",
    reviewUrl: "https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4",
    businessAddress: "1200 Woodward Ave, Detroit, MI 48226",
    sender: { fromName: "Woodward Plumbing via CustomerReady", fromAddress: "reviews@send.customerready.test", replyTo: "owner@woodwardplumbing.test" },
    ...over,
  };
}

const FIXTURES: { readonly [N in OutboundTemplateInput["template"]]: OutboundTemplateInput } = {
  preview_invite: {
    template: "preview_invite",
    to: "owner@woodwardplumbing.test",
    data: {
      previewUrl: "https://woodward.customerready.app/?t=abc123&x=1",
      sender: { fromName: "Brendan at CustomerReady", fromAddress: "brendan@try-customerready.test", replyTo: "brendan@try-customerready.test" },
    },
  },
  review_request: { template: "review_request", to: "pat@example.test", data: reviewData() },
  review_reminder: { template: "review_reminder", to: "pat@example.test", data: reviewData() },
};

describe("issue #126: every outbound text part is byte-identical to base", () => {
  for (const [name, input] of Object.entries(FIXTURES)) {
    it(`${name}: subject, text, sender, footer and headers unchanged`, async () => {
      const m = await composeOutbound(input, deps);
      expect({ subject: m.subject, text: m.text, sender: m.sender, footer: m.footer, headers: m.headers, copyStatus: m.copyStatus }).toMatchSnapshot();
    });
  }
});

describe("issue #126: the outbound HTML part is branded and keeps the CAN-SPAM footer in order", () => {
  for (const [name, input] of Object.entries(FIXTURES)) {
    it(`${name}: chrome present, legal footer in order, plain-text alternative kept`, async () => {
      const m = await composeOutbound(input, deps);
      expect(m.text.length).toBeGreaterThan(0);
      expect(m.html).toContain("background:#122019");
      expect(m.html).toContain('alt="CustomerReady"');
      expect(m.html).toContain(`mailto:${CONTACT_INBOX}`);
      expect(m.html).toContain('src="https://customerready.app/brand/customerready-logo.png"');
      // Issue #126 (Brendan, 2026-11-11): the footer line reads exactly "a product of The North Consulting".
      expect(m.html).toContain(">a product of The North Consulting<br>2222 West Grand River Avenue STE A, Okemos, MI 48864</td>");
      expect(m.html).not.toMatch(/HoundStack/i);
      expect(m.text).toContain("Websites for local businesses");
      expect(m.text.trimEnd().split("\n").slice(-2)).toEqual(["a product of The North Consulting", "2222 West Grand River Avenue STE A, Okemos, MI 48864"]);
      const esc = (v: string) => v.replace(/&/g, "&amp;");
      const order = [
        esc(m.footer.adDisclosure),
        ...(m.footer.businessAddress ? [esc(m.footer.businessAddress)] : []),
        esc(m.footer.postalAddress),
        `href="${esc(m.footer.unsubscribeUrl)}"`,
        `mailto:${CONTACT_INBOX}`,
      ].map((needle) => {
        const at = m.html.indexOf(needle);
        expect(at, needle).toBeGreaterThan(-1);
        return at;
      });
      expect([...order].sort((a, b) => a - b)).toEqual(order);
    });
  }

  it("a business name with markup arrives escaped", async () => {
    const m = await composeOutbound({ template: "review_request", to: "pat@example.test", data: reviewData({ businessName: "Woodward & Sons \"Best\"" }) }, deps);
    expect(m.html).not.toMatch(/<script/i);
    expect(m.html).toContain("Woodward &amp; Sons &quot;Best&quot;");
  });
});

/** Issue #126 previews, off by default. Set EMAIL_PREVIEW_DIR to write `<dir>/outbound-<name>.html`. */
describe("issue #126: outbound HTML previews", () => {
  const dir = process.env.EMAIL_PREVIEW_DIR;
  it.runIf(Boolean(dir))("writes one preview per template", async () => {
    mkdirSync(dir!, { recursive: true });
    for (const [name, input] of Object.entries(FIXTURES)) writeFileSync(join(dir!, `outbound-${name}.html`), (await composeOutbound(input, deps)).html);
  });
});
