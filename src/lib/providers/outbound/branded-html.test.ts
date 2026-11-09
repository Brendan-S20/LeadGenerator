/**
 * Issue #126: brand styling for outbound mail, look only.
 *
 * The text part, subject, sender, footer and headers are pinned in
 * `__snapshots__/branded-html.test.ts.snap`, written from base `main`
 * (1ccc1ad) BEFORE the HTML was restyled, so a pass proves they are
 * byte-identical to base.
 */

import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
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
