import { describe, expect, it } from "vitest";
import { ensureFoundationTestPrice, FOUNDATION_LOOKUP_KEY, StripeTestSetupError, testSetupEnvLines } from "./stripe-test-setup";
import { STRIPE_API_VERSION } from "./stripe";

/** The test-mode setup behind scripts/stripe-test-setup.ts, against a scripted `fetch`. No key is real. */

const TEST_KEY = "sk_test_51FAKEkeyForTestsOnly0123456789";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function scripted(answers: { existing?: unknown[]; livemode?: boolean } = {}) {
  const calls: { method: string; path: string; query: string; body: string; headers: Headers }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ method, path: url.pathname, query: url.searchParams.toString(), body: String(init?.body ?? ""), headers: new Headers(init?.headers) });
    if (method === "GET" && url.pathname === "/v1/prices") return json({ object: "list", data: answers.existing ?? [] });
    if (method === "POST" && url.pathname === "/v1/products") return json({ id: "prod_TEST1", object: "product", livemode: answers.livemode ?? false });
    if (method === "POST" && url.pathname === "/v1/prices") {
      return json({ id: "price_TEST1", object: "price", livemode: answers.livemode ?? false, active: true, currency: "usd", unit_amount: 14900, recurring: { interval: "month", interval_count: 1 }, product: "prod_TEST1" });
    }
    return json({}, 404);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe("ensureFoundationTestPrice", () => {
  it("refuses a live key, a missing key and a publishable key before any request", async () => {
    for (const key of ["sk_live_51abc", "rk_live_51abc", undefined, "", "pk_test_51abc"]) {
      const { fetchImpl, calls } = scripted();
      await expect(ensureFoundationTestPrice({ secretKey: key, fetchImpl })).rejects.toBeInstanceOf(StripeTestSetupError);
      expect(calls).toEqual([]);
    }
  });

  it("creates the Foundation product and a $149 monthly USD price, pinned version, idempotency key on each POST", async () => {
    let n = 0;
    const { fetchImpl, calls } = scripted();
    const result = await ensureFoundationTestPrice({ secretKey: TEST_KEY, fetchImpl, idempotencyKey: () => `idem-${(n += 1)}` });
    expect(result).toEqual({ productId: "prod_TEST1", priceId: "price_TEST1", reused: false });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /v1/prices", "POST /v1/products", "POST /v1/prices"]);
    expect(new URLSearchParams(calls[0]!.query).get("lookup_keys[]")).toBe(FOUNDATION_LOOKUP_KEY);
    expect([...new URLSearchParams(calls[1]!.body)]).toEqual([
      ["name", "CustomerReady Foundation"],
      ["metadata[tier]", "foundation"],
    ]);
    expect([...new URLSearchParams(calls[2]!.body)]).toEqual([
      ["product", "prod_TEST1"],
      ["unit_amount", "14900"],
      ["currency", "usd"],
      ["recurring[interval]", "month"],
      ["lookup_key", FOUNDATION_LOOKUP_KEY],
      ["metadata[tier]", "foundation"],
    ]);
    for (const c of calls) expect(c.headers.get("stripe-version")).toBe(STRIPE_API_VERSION);
    expect(calls.map((c) => c.headers.get("idempotency-key"))).toEqual([null, "idem-1", "idem-2"]);
    expect(testSetupEnvLines(result)).toEqual(["STRIPE_PRICE_FOUNDATION=price_TEST1"]);
  });

  it("run twice: a matching active price is reused and nothing is created", async () => {
    const { fetchImpl, calls } = scripted({
      existing: [{ id: "price_OLD1", livemode: false, active: true, currency: "usd", unit_amount: 14900, recurring: { interval: "month", interval_count: 1 }, product: "prod_OLD1" }],
    });
    expect(await ensureFoundationTestPrice({ secretKey: TEST_KEY, fetchImpl })).toEqual({ productId: "prod_OLD1", priceId: "price_OLD1", reused: true });
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
  });

  it("an existing price that does not match the ladder is refused, never edited", async () => {
    const { fetchImpl, calls } = scripted({
      existing: [{ id: "price_OLD1", livemode: false, active: true, currency: "usd", unit_amount: 9900, recurring: { interval: "month", interval_count: 1 }, product: "prod_OLD1" }],
    });
    await expect(ensureFoundationTestPrice({ secretKey: TEST_KEY, fetchImpl })).rejects.toThrow(/Archive it/);
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
  });

  it("a live-mode answer stops the run; the key never appears in an error", async () => {
    const { fetchImpl } = scripted({ livemode: true });
    const err: unknown = await ensureFoundationTestPrice({ secretKey: TEST_KEY, fetchImpl }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StripeTestSetupError);
    expect((err as Error).message).not.toContain(TEST_KEY);
  });
});
