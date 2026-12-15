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

describe("draftFinalInvoice (cancelled subscription)", () => {
  /** `items`: rows already at Stripe, with the invoice each is on. */
  function canceled(items: { row: string; invoice: string | null }[], drafts: object[] = []) {
    const calls: { method: string; url: string; body: Record<string, string> }[] = [];
    const draft = { id: "in_1", livemode: false, status: "draft", auto_advance: false };
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ method: init.method!, url, body: Object.fromEntries(new URLSearchParams(String(init.body ?? ""))) });
      if (url.endsWith("/v1/account")) return Response.json({ id: STRIPE_SANDBOX_ACCOUNT_ID });
      if (url.includes("/v1/checkout/sessions/")) return Response.json({ livemode: false, customer: "cus_1", subscription: "sub_1" });
      if (init.method === "GET" && url.includes("/v1/invoiceitems")) {
        return Response.json({ data: items.map((i, n) => ({ id: `ii_${n}`, invoice: i.invoice, metadata: { ledger_row_id: i.row } })), has_more: false });
      }
      if (init.method === "GET") return Response.json({ data: drafts, has_more: false });
      return Response.json(url.includes("/v1/invoiceitems") ? { id: "ii_new", livemode: false } : draft);
    }) as unknown as typeof fetch;
    return { calls, fetchImpl, posts: () => calls.filter((c) => c.method === "POST").map((c) => [c.url.replace("https://api.stripe.com", ""), c.body]) };
  }
  const run = (s: ReturnType<typeof canceled>) => stripeSandboxUsageInvoicer({ secretKey: "sk_test_abc", fetchImpl: s.fetchImpl }).draftFinalInvoice("cs_test_1", LINES);

  it("makes one draft, moves a still-pending item onto it, adds the rest, and never finalizes", async () => {
    const s = canceled([{ row: "row-1", invoice: null }]);
    await expect(run(s)).resolves.toBe(2);
    expect(s.posts()).toEqual([
      ["/v1/invoices", { customer: "cus_1", pending_invoice_items_behavior: "exclude", "metadata[final_usage_for]": "sub_1" }],
      ["/v1/invoices/in_1/add_lines", { "lines[0][invoice_item]": "ii_0" }],
      ["/v1/invoiceitems", { customer: "cus_1", invoice: "in_1", amount: "50", currency: "usd", description: "Call minutes", "metadata[ledger_row_id]": "row-2" }],
    ]);
  });

  it("reuses its own draft and does nothing once every line is on an invoice", async () => {
    const reuse = canceled([{ row: "row-1", invoice: "in_1" }], [{ id: "in_1", metadata: { final_usage_for: "sub_1" } }]);
    await expect(run(reuse)).resolves.toBe(1);
    expect(reuse.posts().map(([path]) => path)).toEqual(["/v1/invoiceitems"]);
    const done = canceled([{ row: "row-1", invoice: "in_1" }, { row: "row-2", invoice: "in_1" }]);
    await expect(run(done)).resolves.toBe(0);
    expect(done.posts()).toEqual([]);
  });
});
