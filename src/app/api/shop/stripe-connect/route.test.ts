import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { stripeSignatureHeader } from "@/lib/providers/billing";
import { memoryConnectStore, connectStatusOf } from "@/lib/providers/db/stripe-connect";
import { setConnectStoreForTests } from "@/app/_lib/shop/wiring";
import { POST } from "./route";
import { POST as PLATFORM_POST } from "../../billing/stripe/route";

/**
 * The Connect webhook route (issue #174, ADR-0051), end to end on an
 * in-memory store. Signed with fixed test secrets; no request leaves the
 * process. Required by #174: a forged or unsigned Connect webhook is refused.
 */

const CONNECT_SECRET = "whsec_test_connect_endpoint_secret";
const PLATFORM_SECRET = "whsec_test_platform_endpoint_secret";
const SLUG = "fixture-apparel";
const ACCT = "acct_1TESTfixture";
const ENV_KEYS = ["STRIPE_CONNECT_WEBHOOK_SECRET", "STRIPE_WEBHOOK_SECRET", "SHOP_ENABLED", "STRIPE_SECRET_KEY"] as const;

let saved: Record<string, string | undefined>;
let store: ReturnType<typeof memoryConnectStore>;
const nowS = () => Math.floor(Date.now() / 1000);

beforeEach(async () => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.STRIPE_CONNECT_WEBHOOK_SECRET = CONNECT_SECRET;
  process.env.STRIPE_WEBHOOK_SECRET = PLATFORM_SECRET;
  process.env.SHOP_ENABLED = "true";
  store = memoryConnectStore();
  setConnectStoreForTests(store);
  await store.saveAccount(SLUG, { accountId: ACCT, chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: false, disabledReason: null, livemode: false }, new Date((nowS() - 3600) * 1000));
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  setConnectStoreForTests(undefined);
});

const updated = (id: string, flags: { charges: boolean; payouts: boolean }, created = nowS(), over: Record<string, unknown> = {}) => ({
  id,
  object: "event",
  type: "account.updated",
  livemode: false,
  created,
  account: ACCT,
  data: {
    object: {
      id: ACCT,
      object: "account",
      charges_enabled: flags.charges,
      payouts_enabled: flags.payouts,
      details_submitted: true,
      livemode: false,
      requirements: { disabled_reason: null },
      email: "owner@fixture.test",
    },
  },
  ...over,
});

const deauthorized = (id: string, created = nowS()) => ({
  id,
  object: "event",
  type: "account.application.deauthorized",
  livemode: false,
  created,
  account: ACCT,
  data: { object: { id: "ca_1TESTplatform", object: "application", name: "CustomerReady" } },
});

function request(body: string, signature: string | null, path = "/api/shop/stripe-connect"): NextRequest {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (signature !== null) headers["stripe-signature"] = signature;
  return new NextRequest(new URL(`https://customerready.app${path}`), { method: "POST", headers, body });
}

function signed(event: unknown, secret = CONNECT_SECRET, at = nowS()): NextRequest {
  const body = JSON.stringify(event);
  return request(body, stripeSignatureHeader(body, secret, at));
}

const status = async () => connectStatusOf(await store.forTenant(SLUG));

describe("POST /api/shop/stripe-connect refuses anything not signed by the Connect endpoint", () => {
  it("an unsigned delivery is 400 and changes nothing", async () => {
    const res = await POST(request(JSON.stringify(updated("evt_unsigned", { charges: true, payouts: true })), null));
    expect(res.status).toBe(400);
    expect(await res.text()).toBe("");
    expect(await status()).toBe("onboarding_incomplete");
  });

  it("a forged signature (wrong secret, edited body, garbage header, stale timestamp) is 400 and changes nothing", async () => {
    const body = JSON.stringify(updated("evt_forged", { charges: true, payouts: true }));
    const forgedBody = JSON.stringify(updated("evt_forged", { charges: true, payouts: true }, nowS(), { type: "account.application.deauthorized" }));
    const cases = [
      request(body, stripeSignatureHeader(body, "whsec_attacker_guess", nowS())),
      request(forgedBody, stripeSignatureHeader(body, CONNECT_SECRET, nowS())),
      request(body, "t=123,v1=nothex"),
      request(body, `t=${nowS()},v1=${"0".repeat(64)}`),
      request(body, stripeSignatureHeader(body, CONNECT_SECRET, nowS() - 3600)),
    ];
    for (const req of cases) expect((await POST(req)).status).toBe(400);
    expect(await status()).toBe("onboarding_incomplete");
    expect(store.seen.size).toBe(0);
  });

  it("a body signed with the platform subscription secret is refused here", async () => {
    expect((await POST(signed(updated("evt_platform", { charges: true, payouts: true }), PLATFORM_SECRET))).status).toBe(400);
    expect(await status()).toBe("onboarding_incomplete");
  });

  it("refuses everything when the Connect secret is unset, or equals the platform secret", async () => {
    delete process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
    expect((await POST(signed(updated("evt_nosecret", { charges: true, payouts: true })))).status).toBe(400);
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET = PLATFORM_SECRET;
    expect((await POST(signed(updated("evt_same", { charges: true, payouts: true }), PLATFORM_SECRET))).status).toBe(400);
    expect(await status()).toBe("onboarding_incomplete");
  });

  it("a live-mode event is refused in this phase", async () => {
    expect((await POST(signed(updated("evt_live", { charges: true, payouts: true }, nowS(), { livemode: true })))).status).toBe(400);
    expect(await status()).toBe("onboarding_incomplete");
  });

  it("the platform webhook does not accept a Connect-signed body either", async () => {
    const body = JSON.stringify(updated("evt_cross", { charges: true, payouts: true }));
    const res = await PLATFORM_POST(request(body, stripeSignatureHeader(body, CONNECT_SECRET, nowS()), "/api/billing/stripe"));
    expect(res.status).toBe(400);
  });
});

describe("POST /api/shop/stripe-connect applies signed events once, in order", () => {
  it("account.updated moves the status to charges enabled, then payouts enabled", async () => {
    expect((await POST(signed(updated("evt_charges", { charges: true, payouts: false }, nowS() - 10)))).status).toBe(200);
    expect(await status()).toBe("charges_enabled");
    expect((await POST(signed(updated("evt_payouts", { charges: true, payouts: true })))).status).toBe(200);
    expect(await status()).toBe("payouts_enabled");
  });

  it("a replay of the same event id changes nothing, even after a newer status", async () => {
    expect((await POST(signed(updated("evt_once", { charges: true, payouts: true }, nowS() - 5)))).status).toBe(200);
    expect(await store.applyRead({ accountId: ACCT, chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: true, disabledReason: "requirements.past_due", livemode: false }, new Date())).toBe("applied");
    expect(await status()).toBe("onboarding_incomplete");
    expect((await POST(signed(updated("evt_once", { charges: true, payouts: true }, nowS() - 5)))).status).toBe(200);
    expect(await status()).toBe("onboarding_incomplete");
  });

  it("an older event delivered late does not roll the status back", async () => {
    await POST(signed(updated("evt_new", { charges: true, payouts: true }, nowS())));
    await POST(signed(updated("evt_old", { charges: false, payouts: false }, nowS() - 600)));
    expect(await status()).toBe("payouts_enabled");
  });

  it("deauthorization disconnects, is final for that account, and applies with SHOP_ENABLED off", async () => {
    await POST(signed(updated("evt_ok", { charges: true, payouts: true }, nowS() - 30)));
    delete process.env.SHOP_ENABLED;
    expect((await POST(signed(deauthorized("evt_bye")))).status).toBe(200);
    expect(await status()).toBe("disconnected");
    process.env.SHOP_ENABLED = "true";
    await POST(signed(updated("evt_after", { charges: true, payouts: true }, nowS() + 1)));
    expect(await status()).toBe("disconnected");
  });

  it("with SHOP_ENABLED off a signed update is answered 200 and changes nothing", async () => {
    delete process.env.SHOP_ENABLED;
    expect((await POST(signed(updated("evt_off", { charges: true, payouts: true })))).status).toBe(200);
    expect(await status()).toBe("onboarding_incomplete");
  });

  it("an event type this phase does not act on is 200 and changes nothing", async () => {
    expect((await POST(signed({ ...updated("evt_other", { charges: true, payouts: true }), type: "capability.updated" }))).status).toBe(200);
    expect(await status()).toBe("onboarding_incomplete");
  });

  it("no store wired: a deauthorization is 500 so Stripe retries it", async () => {
    setConnectStoreForTests(null);
    expect((await POST(signed(deauthorized("evt_nostore")))).status).toBe(500);
  });
});
