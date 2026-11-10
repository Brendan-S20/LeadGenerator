import { describe, expect, it } from "vitest";
import { BillingError } from "./errors";
import { STANDARD_CONTROLLER, stripeConnectProvider } from "./stripe-connect";

/**
 * The Connect adapter against a mocked `fetch` (issue #174, ADR-0051). No
 * request leaves the process: every Stripe answer below is a fixture shaped
 * from the API reference.
 */

const TEST_ENV = { STRIPE_SECRET_KEY: "sk_test_abc123", CONTROL_DOMAIN: "customerready.app" };
const ACCT = "acct_1TESTalpha";

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: URLSearchParams;
}

function mock(answers: Array<{ status?: number; body: unknown }>) {
  const seen: Seen[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    seen.push({ url: String(url), method: init?.method ?? "GET", headers: { ...(init?.headers as Record<string, string>) }, body: new URLSearchParams(String(init?.body ?? "")) });
    const next = answers.shift();
    if (!next) throw new Error("unexpected request");
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { seen, fetchImpl };
}

const account = (over: Record<string, unknown> = {}) => ({
  id: ACCT,
  object: "account",
  charges_enabled: false,
  payouts_enabled: false,
  details_submitted: false,
  livemode: false,
  requirements: { disabled_reason: "requirements.past_due", currently_due: ["external_account"] },
  business_profile: { name: "Fixture Apparel", support_email: "owner@fixture.test" },
  email: "owner@fixture.test",
  ...over,
});

describe("createAccount: Standard-equivalent controller settings, no fee", () => {
  it("sends the four controller settings, the tenant metadata and the caller's idempotency key, with no Stripe-Account header", async () => {
    const m = mock([{ body: account() }]);
    const snap = await stripeConnectProvider({ env: TEST_ENV, fetchImpl: m.fetchImpl }).createAccount({ tenantSlug: "fixture-apparel", idempotencyKey: "cr-connect:fixture-apparel:first" });
    expect(m.seen).toHaveLength(1);
    const req = m.seen[0]!;
    expect(req.method).toBe("POST");
    expect(req.url).toBe("https://api.stripe.com/v1/accounts");
    for (const [k, v] of STANDARD_CONTROLLER) expect(req.body.get(k)).toBe(v);
    expect(req.body.get("controller[stripe_dashboard][type]")).toBe("full");
    expect(req.body.get("controller[fees][payer]")).toBe("account");
    expect(req.body.get("controller[losses][payments]")).toBe("stripe");
    expect(req.body.get("metadata[tenant_slug]")).toBe("fixture-apparel");
    expect(req.body.has("type")).toBe(false);
    expect([...req.body.keys()].some((k) => /application_fee|fee_percent|express|custom/i.test(k))).toBe(false);
    expect(req.headers["Idempotency-Key"]).toBe("cr-connect:fixture-apparel:first");
    expect(req.headers["Stripe-Account"]).toBeUndefined();
    expect(req.headers.Authorization).toBe("Bearer sk_test_abc123");
    // Only capability flags survive: nothing of the business's name or email.
    expect(snap).toEqual({ accountId: ACCT, chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: false, disabledReason: "requirements.past_due", livemode: false });
    expect(JSON.stringify(snap)).not.toMatch(/Fixture Apparel|owner@/);
  });

  it("refuses a live key before any request, and an unset key", async () => {
    for (const key of ["sk_live_abc123", "rk_live_abc123"]) {
      const m = mock([]);
      await expect(stripeConnectProvider({ env: { STRIPE_SECRET_KEY: key, BILLING_LIVE_ENABLED: "true" }, fetchImpl: m.fetchImpl }).createAccount({ tenantSlug: "a", idempotencyKey: "cr-connect:a:first" })).rejects.toMatchObject({ kind: "live_disabled" });
      expect(m.seen).toHaveLength(0);
    }
    const m = mock([]);
    await expect(stripeConnectProvider({ env: {}, fetchImpl: m.fetchImpl }).retrieveAccount(ACCT)).rejects.toMatchObject({ kind: "not_configured" });
    expect(m.seen).toHaveLength(0);
  });

  it("refuses a live-mode account in the answer", async () => {
    const m = mock([{ body: account({ livemode: true }) }]);
    await expect(stripeConnectProvider({ env: TEST_ENV, fetchImpl: m.fetchImpl }).createAccount({ tenantSlug: "a", idempotencyKey: "cr-connect:a:first" })).rejects.toMatchObject({ kind: "malformed_response" });
  });
});

describe("createAccountLink: return and refresh on CONTROL_DOMAIN", () => {
  it("asks for account_onboarding with both URLs", async () => {
    const m = mock([{ body: { object: "account_link", url: "https://connect.stripe.com/setup/s/abc", expires_at: 1_800_000_000 } }]);
    const link = await stripeConnectProvider({ env: TEST_ENV, fetchImpl: m.fetchImpl }).createAccountLink({
      accountId: ACCT,
      returnUrl: "https://customerready.app/account?shop=returned#shop",
      refreshUrl: "https://customerready.app/account?shop=expired#shop",
    });
    expect(link.url).toBe("https://connect.stripe.com/setup/s/abc");
    const body = m.seen[0]!.body;
    expect(m.seen[0]!.url).toBe("https://api.stripe.com/v1/account_links");
    expect(body.get("type")).toBe("account_onboarding");
    expect(body.get("account")).toBe(ACCT);
    expect(body.get("return_url")).toBe("https://customerready.app/account?shop=returned#shop");
    expect(body.get("refresh_url")).toBe("https://customerready.app/account?shop=expired#shop");
  });

  it("refuses a URL off the control domain, plain http, or a look-alike host, before any request", async () => {
    for (const bad of ["https://evil.example/account", "http://customerready.app/account", "https://customerready.app.evil.example/account", "https://customerready.app:8443/account"]) {
      const m = mock([]);
      await expect(
        stripeConnectProvider({ env: TEST_ENV, fetchImpl: m.fetchImpl }).createAccountLink({ accountId: ACCT, returnUrl: bad, refreshUrl: "https://customerready.app/account" }),
      ).rejects.toBeInstanceOf(BillingError);
      expect(m.seen).toHaveLength(0);
    }
  });
});

describe("retrieveAccount: on behalf of the connected account", () => {
  it("GETs /v1/account with the Stripe-Account header", async () => {
    const m = mock([{ body: account({ charges_enabled: true, details_submitted: true, requirements: { disabled_reason: null } }) }]);
    const snap = await stripeConnectProvider({ env: TEST_ENV, fetchImpl: m.fetchImpl }).retrieveAccount(ACCT);
    expect(m.seen[0]!.method).toBe("GET");
    expect(m.seen[0]!.url).toBe("https://api.stripe.com/v1/account");
    expect(m.seen[0]!.headers["Stripe-Account"]).toBe(ACCT);
    expect(snap.chargesEnabled).toBe(true);
    expect(snap.disabledReason).toBeNull();
  });

  it("refuses an id that is not acct_, and an answer for a different account", async () => {
    await expect(stripeConnectProvider({ env: TEST_ENV, fetchImpl: mock([]).fetchImpl }).retrieveAccount("acct_1; drop")).rejects.toMatchObject({ kind: "invalid_request" });
    const m = mock([{ body: account({ id: "acct_1OTHER" }) }]);
    await expect(stripeConnectProvider({ env: TEST_ENV, fetchImpl: m.fetchImpl }).retrieveAccount(ACCT)).rejects.toMatchObject({ kind: "malformed_response" });
  });

  it("retries once on a 5xx, then gives up", async () => {
    const m = mock([{ status: 500, body: { error: { code: "api_error" } } }, { status: 503, body: {} }]);
    await expect(stripeConnectProvider({ env: TEST_ENV, fetchImpl: m.fetchImpl, sleep: async () => {} }).retrieveAccount(ACCT)).rejects.toMatchObject({ kind: "upstream" });
    expect(m.seen).toHaveLength(2);
  });
});

describe("no application fee anywhere in the adapter (Brendan, 2026-11-10: no sales cut)", () => {
  it("the source names no fee parameter", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("./stripe-connect.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/application_fee_amount|application_fee_percent|"application_fee/);
  });
});
