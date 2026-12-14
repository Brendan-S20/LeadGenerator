import { describe, expect, it } from "vitest";
import { STRIPE_SANDBOX_ACCOUNT_ID } from "./stripe-test-setup";
import { stripeSandboxUsageInvoicer } from "./stripe-usage-items";

const LINES = [
  { id: "row-1", lineItem: "Text messaging", amountCents: 30 },
  { id: "row-2", lineItem: "Call minutes", amountCents: 50 },
];

function scripted(account: string = STRIPE_SANDBOX_ACCOUNT_ID, existing: string[] = [], livemode = false) {
  const calls: { method: string; url: string; body: string; key: string | null }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    calls.push({ method: init.method!, url, body: String(init.body ?? ""), key: headers["Idempotency-Key"] ?? null });
    if (url.endsWith("/v1/account")) return Response.json({ id: account });
    if (url.includes("/v1/checkout/sessions/")) return Response.json({ livemode, customer: "cus_1", subscription: "sub_1" });
    if (init.method === "GET") return Response.json({ data: existing.map((row, i) => ({ id: `ii_${i}`, metadata: { ledger_row_id: row } })), has_more: false });
    return Response.json({ id: "ii_new", livemode: false });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl, posts: () => calls.filter((c) => c.method === "POST") };
}

const invoicer = (s: ReturnType<typeof scripted>, secretKey = "sk_test_abc") => stripeSandboxUsageInvoicer({ secretKey, fetchImpl: s.fetchImpl });

describe("stripeSandboxUsageInvoicer", () => {
  it("adds only the lines not already there, keyed by the ledger row", async () => {
    const s = scripted(STRIPE_SANDBOX_ACCOUNT_ID, ["row-1"]);
    await expect(invoicer(s).addLines("cs_test_1", LINES)).resolves.toBe(1);
    expect(s.posts()).toHaveLength(1);
    expect(s.posts()[0]!.key).toBe("usage-ledger-row-2");
    expect(Object.fromEntries(new URLSearchParams(s.posts()[0]!.body))).toEqual({
      customer: "cus_1",
      subscription: "sub_1",
      amount: "50",
      currency: "usd",
      description: "Call minutes",
      "metadata[ledger_row_id]": "row-2",
    });
  });

  it("makes no request with a live key or a live session", async () => {
    const s = scripted();
    await expect(invoicer(s, "sk_live_abc").addLines("cs_test_1", LINES)).rejects.toThrow("test-mode");
    await expect(invoicer(s).addLines("cs_live_1", LINES)).rejects.toThrow("test-mode");
    expect(s.calls).toHaveLength(0);
  });

  it("adds nothing for another account or a live-mode answer", async () => {
    const other = scripted("acct_other");
    await expect(invoicer(other).addLines("cs_test_1", LINES)).rejects.toThrow("sandbox");
    const live = scripted(STRIPE_SANDBOX_ACCOUNT_ID, [], true);
    await expect(invoicer(live).addLines("cs_test_1", LINES)).rejects.toThrow("live mode");
    expect([...other.posts(), ...live.posts()]).toHaveLength(0);
  });
});
