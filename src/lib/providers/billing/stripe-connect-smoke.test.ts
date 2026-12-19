import { describe, expect, it } from "vitest";
import { BillingError } from "./errors";
import { stripeConnectProvider } from "./stripe-connect";
import { runSmoke } from "../../../../scripts/stripe-connect-smoke";

const okAccount = { id: "acct_1SMOKEmock", object: "account", charges_enabled: false, payouts_enabled: false, details_submitted: false, livemode: false };

describe("stripe-connect smoke (mocked)", () => {
  it("runs create, link, retrieve in order against a mock and returns capability flags only", async () => {
    const paths: string[] = [];
    const fetchImpl = (async (url: string | URL) => {
      const p = new URL(String(url)).pathname;
      paths.push(p);
      const body = p === "/v1/account_links" ? { object: "account_link", url: "https://connect.stripe.com/x", expires_at: 2_000_000_000 } : okAccount;
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    const out = await runSmoke(stripeConnectProvider({ env: { STRIPE_SECRET_KEY: "sk_test_x1", CONTROL_DOMAIN: "customerready.app" }, fetchImpl }), "smoke-fixture");
    expect(paths).toEqual(["/v1/accounts", "/v1/account_links", "/v1/account"]);
    expect(out.steps).toHaveLength(3);
    expect(out.steps.join(" ")).not.toMatch(/sk_|acct_/);
  });

  it("a live key makes no request at all", async () => {
    let calls = 0;
    const fetchImpl = (async () => { calls += 1; return new Response("{}"); }) as typeof fetch;
    const p = stripeConnectProvider({ env: { STRIPE_SECRET_KEY: "sk_live_x1", CONTROL_DOMAIN: "customerready.app" }, fetchImpl });
    await expect(runSmoke(p, "smoke-fixture")).rejects.toBeInstanceOf(BillingError);
    expect(calls).toBe(0);
  });
});
