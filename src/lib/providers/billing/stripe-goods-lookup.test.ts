import { describe, expect, it } from "vitest";
import { findGoodsSession } from "./stripe-goods-lookup";

const env = { STRIPE_SECRET_KEY: "sk_test_abc123" };
const ACCT = "acct_1TESTalpha";
const paid = { id: "cs_test_a1", object: "checkout.session", mode: "payment", payment_status: "paid", livemode: false, payment_intent: "pi_a1", client_reference_id: "alpha-apparel", amount_total: 100, amount_subtotal: 100 };

function mock(data: unknown[]) {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    seen.push({ url: String(url), headers: { ...(init?.headers as Record<string, string>) } });
    return new Response(JSON.stringify({ object: "list", data }), { status: 200 });
  }) as typeof fetch;
  return { seen, fetchImpl };
}

describe("findGoodsSession", () => {
  it("asks the connected account for the session behind that payment", async () => {
    const m = mock([paid]);
    expect(await findGoodsSession(ACCT, "pi_a1", { env, fetchImpl: m.fetchImpl })).toMatchObject({ sessionId: "cs_test_a1", tenantSlug: "alpha-apparel", paymentIntentId: "pi_a1" });
    expect(m.seen[0]!.url).toBe("https://api.stripe.com/v1/checkout/sessions?payment_intent=pi_a1&limit=1");
    expect(m.seen[0]!.headers["Stripe-Account"]).toBe(ACCT);
  });

  it("counts only a paid test-mode payment session", async () => {
    for (const data of [[], [{ ...paid, mode: "subscription" }], [{ ...paid, payment_status: "unpaid" }], [{ ...paid, livemode: true }]]) {
      expect(await findGoodsSession(ACCT, "pi_a1", { env, fetchImpl: mock(data).fetchImpl })).toBeNull();
    }
  });

  it("refuses a malformed payment intent before any request", async () => {
    const m = mock([]);
    await expect(findGoodsSession(ACCT, "pi_a1&limit=100", { env, fetchImpl: m.fetchImpl })).rejects.toMatchObject({ kind: "invalid_request" });
    expect(m.seen).toHaveLength(0);
  });
});
