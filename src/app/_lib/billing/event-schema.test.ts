import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { tierById } from "@/lib/providers/billing";
import { receiptRowProblem } from "@/lib/providers/db/rules";
import { parseBillingEvent } from "./event-schema";

/**
 * The webhook boundary's invoice.paid rule matches the provider's receipt row
 * rule: an invoice id is `in_` followed by 1 to 200 of [A-Za-z0-9_]. An event
 * the receipt store would refuse is refused here, before any state moves.
 */
const PAID = {
  type: "invoice.paid",
  sessionId: "cs_test_1",
  tenantSlug: "acme-hvac",
  invoiceId: "in_1",
  amountPaidCents: tierById("growth").priceUsd * 100,
  currency: "usd",
  tier: "growth",
  billingReason: "subscription_cycle",
  occurredAt: "2026-10-21T12:00:00.000Z",
  test: true,
} as const;

const receiptFor = (invoiceId: string) => ({
  key: `invoice.paid:${invoiceId}`,
  type: "invoice.paid",
  at: "2026-10-21T12:00:00.000Z",
  invoiceId,
  amountPaidCents: tierById("growth").priceUsd * 100,
  currency: "usd",
  tier: "growth",
  live: false,
});

describe("parseBillingEvent: invoice.paid invoice ids", () => {
  it("accepts a Stripe invoice id", () => {
    const event = parseBillingEvent(PAID);
    expect(event).toMatchObject({ type: "invoice.paid", invoiceId: "in_1" });
    expect(parseBillingEvent({ ...PAID, invoiceId: "in_1PqRsT_uvW09" })).toMatchObject({ invoiceId: "in_1PqRsT_uvW09" });
    expect(parseBillingEvent({ ...PAID, invoiceId: `in_${"a".repeat(200)}` })).toMatchObject({ type: "invoice.paid" });
  });

  it.each([
    ["no prefix", "1"],
    ["another object's prefix", "sub_1"],
    ["a checkout session id", "cs_test_1"],
    ["the prefix alone", "in_"],
    ["upper-case prefix", "IN_1"],
    ["a character outside the set", "in_1-2"],
    ["whitespace", " in_1"],
    ["over the length cap", `in_${"a".repeat(201)}`],
  ])("refuses %s (%s)", (_label, invoiceId) => {
    expect(() => parseBillingEvent({ ...PAID, invoiceId })).toThrow(ZodError);
  });

  it("agrees with the provider's receipt row rule on every case above", () => {
    const ids = ["in_1", "in_1PqRsT_uvW09", `in_${"a".repeat(200)}`, "1", "sub_1", "cs_test_1", "in_", "IN_1", "in_1-2", " in_1", `in_${"a".repeat(201)}`];
    for (const id of ids) {
      let appAccepts = true;
      try {
        parseBillingEvent({ ...PAID, invoiceId: id });
      } catch {
        appAccepts = false;
      }
      expect({ id, appAccepts }).toEqual({ id, appAccepts: receiptRowProblem(receiptFor(id)) === null });
    }
  });
});
