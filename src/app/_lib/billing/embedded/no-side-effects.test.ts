/**
 * ADR-0067 and ADR-0025, read from the source: the embedded code sends no
 * email or text, never posts to /pay or /finalize, and never sets
 * auto_advance=true. The webhook route sends mail only for a live receipt
 * (`!event.test`), pinned here so a change to that guard fails this test.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const files = [
  "src/lib/providers/billing/stripe-embedded.ts",
  "src/app/_lib/billing/embedded/service.ts",
  "src/app/_lib/billing/embedded/gate.ts",
  "src/app/_lib/billing/embedded/checkout-preflight.ts",
  "src/app/control/account/billing/actions.ts",
];
const read = (f: string) => readFileSync(f, "utf8");

describe("embedded code has no side effects outside Stripe's test sandbox", () => {
  it.each(files)("%s imports no mail, text or ops-alert sender", (f) => {
    expect(read(f)).not.toMatch(/customer-email|providers\/email|sendCustomerEmail|transactionalEmail|sendSms|twilio|duplicate-checkout-alert|live-receipt/i);
  });
  it.each(files)("%s never calls /pay or /finalize, or sets auto_advance=true", (f) => {
    const code = read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    expect(code).not.toMatch(/\/pay["'`]|\/finalize|auto_advance/);
  });
  it("the webhook route sends the owner's receipt only for a live event", () => {
    expect(read("src/app/api/billing/stripe/route.ts")).toContain('if (event.type === "checkout.completed" && !event.test) await sendReceipt(event, provider);');
  });
});
