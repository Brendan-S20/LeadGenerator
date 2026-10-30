import { createHmac } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { composeOutbound, type ComposeDeps } from "./compose";
import { isOutboundError } from "./errors";
import { fakeOutboundEmailProvider } from "./fake";
import { silentOutboundLogger } from "./log";
import type { OutboundTemplateInput } from "./templates";
import type { RecipientSource } from "./types";

/**
 * Compliance ruling on #65, gate 6: `owner_customer` (an owner's customer
 * list) pairs with the review templates and nothing else, and the review
 * templates take no other source. `send()` refuses either crossing before the
 * suppression check and before any transport call.
 */

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-review-source-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const deps: ComposeDeps = {
  unsubscribeToken: (e) => `1.${createHmac("sha256", "k".repeat(32)).update(e).digest("base64url")}`,
  unsubscribeOrigin: "https://app.customerready.test",
  env: { OUTBOUND_POSTAL_ADDRESS: "The North, PO Box 4417, Grand Rapids, MI 49501" },
};

const review: OutboundTemplateInput = {
  template: "review_request",
  to: "pat@example.test",
  data: {
    customerName: "Pat Lee",
    businessName: "Woodward Plumbing",
    reviewUrl: "https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4",
    businessAddress: "1200 Woodward Ave, Detroit, MI 48226",
    sender: { fromName: "Woodward Plumbing via CustomerReady", fromAddress: "reviews@send.askreviews.test", replyTo: "owner@woodward.test" },
  },
};
const invite: OutboundTemplateInput = {
  template: "preview_invite",
  to: "owner@woodward.test",
  data: { previewUrl: "https://woodward.customerready.app/?t=abc123", sender: { fromName: "CustomerReady", fromAddress: "a@try.test", replyTo: "a@try.test" } },
};

describe("send(): owner_customer and the review templates go together only", () => {
  it.each([
    ["a pitch to an owner's customer", invite, "owner_customer"],
    ["a review request to a crawled address", review, "own_site_crawl"],
    ["a review request to an owner-provided address", review, "owner_provided"],
  ] as const)("refuses %s, and checks nothing else", async (_label, input, source) => {
    let asked = 0;
    const provider = fakeOutboundEmailProvider({ gate: { isSuppressed: async () => (asked++, false) }, logger: silentOutboundLogger, outbox: { dir } });
    const message = await composeOutbound(input, deps);
    const err = await provider.send({ message, recipientSource: source as RecipientSource, prospect: { sample: false } }).catch((e: unknown) => e);
    expect(isOutboundError(err) && err.kind === "invalid_request").toBe(true);
    expect(asked).toBe(0);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("sends a review request to an owner_customer address", async () => {
    const provider = fakeOutboundEmailProvider({ gate: { isSuppressed: async () => false }, logger: silentOutboundLogger, outbox: { dir } });
    const result = await provider.send({ message: await composeOutbound(review, deps), recipientSource: "owner_customer", prospect: { sample: false } });
    expect(result.sent).toBe(true);
  });
});
