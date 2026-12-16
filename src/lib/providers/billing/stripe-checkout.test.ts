/**
 * `createCheckoutSession` and `checkoutSessionContext` against a scripted
 * `fetch` (ADR-0031). Nothing leaves the process and no key is real. Pins the
 * gate before any request, the exact form body, the pinned version and the
 * idempotency key, the tier rule (Foundation only today), the return URL
 * rule, the checks on Stripe's answer, and that neither the key nor the
 * hosted URL reaches a log line or an error.
 */

import { describe, expect, it } from "vitest";
import { isBillingError, type BillingError } from "./errors";
import type { BillingLogRecord } from "./log";
import { STRIPE_API_VERSION, stripeBillingProvider, type StripeBillingOptions } from "./stripe";

const TEST_KEY = "sk_test_51FAKEkeyForTestsOnly0123456789";
const LIVE_KEY = "sk_live_51FAKEliveKeyNeverReal0123456789";
const PRICE = "price_1TESTfoundation149";
const SESSION = "cs_test_b1C2d3E4checkout";
const HOSTED = "https://checkout.stripe.com/c/pay/cs_test_b1C2d3E4checkout#secretFragment";
const SLUG = "woodward-plumbing";
const RETURN = "https://customerready.app/account";

interface Req {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: string | null;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function created(overrides: Record<string, unknown> = {}) {
  return {
    id: SESSION,
    object: "checkout.session",
    livemode: false,
    mode: "subscription",
    status: "open",
    url: HOSTED,
    client_reference_id: SLUG,
    customer_details: null,
    ...overrides,
  };
}

function harness(handler: (req: Req, n: number) => Response, options: Partial<StripeBillingOptions> = {}) {
  const requests: Req[] = [];
  const logs: BillingLogRecord[] = [];
  let keys = 0;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const req: Req = {
      method: (init?.method ?? "GET").toUpperCase(),
      path: url.pathname,
      query: url.searchParams,
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : null,
    };
    requests.push(req);
    return handler(req, requests.length);
  }) as typeof fetch;
  const billing = stripeBillingProvider({
    env: { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_PRICE_FOUNDATION: PRICE },
    fetchImpl,
    logger: (r) => logs.push(r),
    sleep: async () => {},
    random: () => 0.5,
    idempotencyKey: () => `idem-${(keys += 1)}`,
    ...options,
  });
  return { billing, requests, logs };
}

async function refusal(run: () => Promise<unknown>): Promise<BillingError> {
  try {
    await run();
  } catch (err) {
    if (isBillingError(err)) return err;
    throw err;
  }
  throw new Error("expected a refusal");
}

describe("createCheckoutSession", () => {
  it("POSTs one subscription-mode session: the tier's price, quantity 1, our slug as client_reference_id and in both metadata sets, the account page back", async () => {
    const { billing, requests } = harness(() => json(created()));
    const result = await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN });
    expect(result).toEqual({ sessionId: SESSION, redirectPath: HOSTED, live: false });

    expect(requests).toHaveLength(1);
    const [req] = requests;
    expect(req!.method).toBe("POST");
    expect(req!.path).toBe("/v1/checkout/sessions");
    expect(req!.headers.get("authorization")).toBe(`Bearer ${TEST_KEY}`);
    expect(req!.headers.get("stripe-version")).toBe(STRIPE_API_VERSION);
    expect(req!.headers.get("idempotency-key")).toBe("idem-1");
    expect(req!.headers.get("content-type")).toBe("application/x-www-form-urlencoded");
    expect([...new URLSearchParams(req!.body ?? "")]).toEqual([
      ["mode", "subscription"],
      ["line_items[0][price]", PRICE],
      ["line_items[0][quantity]", "1"],
      ["client_reference_id", SLUG],
      ["metadata[slug]", SLUG],
      ["metadata[tier]", "foundation"],
      ["subscription_data[metadata][slug]", SLUG],
      ["subscription_data[metadata][tier]", "foundation"],
      // Stripe fills in {CHECKOUT_SESSION_ID} on the way back (the account page's confirming state).
      ["success_url", `${RETURN}?checkout_session={CHECKOUT_SESSION_ID}`],
      ["cancel_url", RETURN],
    ]);
  });

  it("issue #55: asks Stripe for its required Terms box only once STRIPE_TERMS_URL_SET is exactly true", async () => {
    const body = async (env: Record<string, string | undefined>) => {
      const { billing, requests } = harness(() => json(created()), { env: { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_PRICE_FOUNDATION: PRICE, ...env } });
      await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN });
      return new URLSearchParams(requests[0]!.body ?? "");
    };
    expect((await body({ STRIPE_TERMS_URL_SET: "true" })).get("consent_collection[terms_of_service]")).toBe("required");
    expect((await body({ STRIPE_TERMS_URL_SET: " true " })).get("consent_collection[terms_of_service]")).toBe("required");
    for (const off of [{}, { STRIPE_TERMS_URL_SET: "" }, { STRIPE_TERMS_URL_SET: "True" }, { STRIPE_TERMS_URL_SET: "1" }]) {
      expect((await body(off)).has("consent_collection[terms_of_service]"), JSON.stringify(off)).toBe(false);
    }
  });

  it("sends no trial, no promotion code field, no customer email and no add-on (INV-28 ROSCA (2) (c))", async () => {
    const { billing, requests } = harness(() => json(created()));
    await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN });
    const body = requests[0]!.body ?? "";
    for (const absent of ["trial", "allow_promotion_codes", "discounts", "customer_email", "line_items%5B1%5D", "payment_method_types"]) expect(body).not.toContain(absent);
  });

  it("with no return URL given, Stripe sends the buyer back to https://<CONTROL_DOMAIN>/account", async () => {
    const { billing, requests } = harness(() => json(created()), { env: { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_PRICE_FOUNDATION: PRICE, CONTROL_DOMAIN: "control.example" } });
    await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation" });
    const body = new URLSearchParams(requests[0]!.body ?? "");
    expect(body.get("success_url")).toBe("https://control.example/account?checkout_session={CHECKOUT_SESSION_ID}");
    expect(body.get("cancel_url")).toBe("https://control.example/account");
  });

  it("a localhost return URL is allowed under a test key; another host is refused before any request", async () => {
    const local = harness(() => json(created()));
    await local.billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: "http://localhost:3000/account" });
    expect(new URLSearchParams(local.requests[0]!.body ?? "").get("success_url")).toBe("http://localhost:3000/account?checkout_session={CHECKOUT_SESSION_ID}");

    const foreign = harness(() => json(created()));
    expect((await refusal(() => foreign.billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: "https://evil.example/account" }))).kind).toBe("invalid_request");
    expect(foreign.requests).toEqual([]);
  });

  it("the gate first: no key is not_configured, a live key is live_disabled, both with no request", async () => {
    const none = harness(() => json(created()), { env: { STRIPE_PRICE_FOUNDATION: PRICE } });
    expect((await refusal(() => none.billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN }))).kind).toBe("not_configured");
    expect(none.requests).toEqual([]);

    const live = harness(() => json(created({ livemode: true })), { env: { STRIPE_SECRET_KEY: LIVE_KEY, STRIPE_PRICE_FOUNDATION: PRICE } });
    expect((await refusal(() => live.billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN }))).kind).toBe("live_disabled");
    expect(live.requests).toEqual([]);

    const flagWrong = harness(() => json(created({ livemode: true })), { env: { STRIPE_SECRET_KEY: LIVE_KEY, STRIPE_PRICE_FOUNDATION: PRICE, BILLING_LIVE_ENABLED: "TRUE" } });
    expect((await refusal(() => flagWrong.billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN }))).kind).toBe("live_disabled");
    expect(flagWrong.requests).toEqual([]);
  });

  it("only a tier on the ladder: an unknown tier is refused with no request, whatever price is set (issue #129: Growth and Command are available)", async () => {
    const { billing, requests } = harness(() => json(created()), {
      env: { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_PRICE_FOUNDATION: PRICE, STRIPE_PRICE_GROWTH: "price_growth", STRIPE_PRICE_COMMAND: "price_command" },
    });
    for (const tier of ["enterprise", ""] as const) {
      expect((await refusal(() => billing.createCheckoutSession({ tenantSlug: SLUG, tier: tier as "growth", returnUrl: RETURN }))).kind, tier).toBe("invalid_request");
    }
    expect(requests).toEqual([]);
  });

  it("a missing or malformed STRIPE_PRICE_FOUNDATION is not_configured, naming the variable, with no request", async () => {
    for (const price of [undefined, "", "prod_123", "sk_test_oops"]) {
      const { billing, requests } = harness(() => json(created()), { env: { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_PRICE_FOUNDATION: price } });
      const err = await refusal(() => billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN }));
      expect(err.kind).toBe("not_configured");
      expect(err.message).toContain("STRIPE_PRICE_FOUNDATION");
      expect(requests).toEqual([]);
    }
  });

  it("refuses a slug that is not ours in shape, with no request", async () => {
    const { billing, requests } = harness(() => json(created()));
    for (const slug of ["", "  ", "Not A Slug", "../x"]) {
      expect((await refusal(() => billing.createCheckoutSession({ tenantSlug: slug, tier: "foundation", returnUrl: RETURN }))).kind).toBe("invalid_request");
    }
    expect(requests).toEqual([]);
  });

  it("checks Stripe's answer: a live session under a test key, another tenant reference, a URL that is not https", async () => {
    const live = harness(() => json(created({ livemode: true, id: "cs_live_x1" })));
    expect((await refusal(() => live.billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN }))).kind).toBe("live_disabled");

    const other = harness(() => json(created({ client_reference_id: "someone-else" })));
    expect((await refusal(() => other.billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN }))).kind).toBe("malformed_response");

    const http = harness(() => json(created({ url: "http://checkout.stripe.com/c/pay/x" })));
    expect((await refusal(() => http.billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN }))).kind).toBe("malformed_response");

    const payment = harness(() => json(created({ mode: "payment" })));
    expect((await refusal(() => payment.billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN }))).kind).toBe("malformed_response");
  });

  it("a 500 then a 200 retries with the SAME idempotency key", async () => {
    const { billing, requests } = harness((_req, n) => (n === 1 ? json({ error: { type: "api_error" } }, 500) : json(created())));
    await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN });
    expect(requests.map((r) => r.headers.get("idempotency-key"))).toEqual(["idem-1", "idem-1"]);
  });

  it("neither the key nor the hosted URL reaches a log line or an error", async () => {
    const ok = harness(() => json(created()), { logger: undefined });
    const logs: BillingLogRecord[] = [];
    const quiet = harness(() => json(created()), { logger: (r) => logs.push(r) });
    await ok.billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN });
    await quiet.billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN });

    const failing = harness(() => json({ error: { type: "invalid_request_error", code: "resource_missing", message: `No such price: ${PRICE} for ${TEST_KEY}` } }, 400), { logger: (r) => logs.push(r) });
    const err = await refusal(() => failing.billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN }));
    const text = JSON.stringify(logs) + err.message + JSON.stringify(err);
    expect(text).not.toContain(TEST_KEY);
    expect(text).not.toContain(HOSTED);
    expect(text).not.toContain("secretFragment");
    expect(text).not.toContain("No such price");
  });
});

describe("checkoutSessionContext", () => {
  const read = (overrides: Record<string, unknown> = {}) => ({
    id: SESSION,
    object: "checkout.session",
    livemode: false,
    status: "open",
    url: HOSTED,
    created: 1_760_000_000,
    client_reference_id: SLUG,
    metadata: { slug: SLUG, tier: "foundation" },
    customer_details: { email: "owner@private.example" },
    ...overrides,
  });

  it("reads the slug, tier, mode, status and hosted page from Stripe's own session (one GET)", async () => {
    const { billing, requests } = harness(() => json(read()));
    expect(await billing.checkoutSessionContext(SESSION)).toEqual({
      sessionId: SESSION,
      tenantSlug: SLUG,
      tier: "foundation",
      live: false,
      status: "open",
      paid: false,
      hostedUrl: HOSTED,
      createdAt: new Date(1_760_000_000 * 1000),
    });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET /v1/checkout/sessions/${SESSION}`]);
    expect(requests[0]!.headers.get("stripe-version")).toBe(STRIPE_API_VERSION);
  });

  it("paid only when complete and paid (or no payment required); an unpaid or open session is not", async () => {
    for (const [overrides, paid] of [
      [{ status: "complete", url: null, payment_status: "paid" }, true],
      [{ status: "complete", url: null, payment_status: "no_payment_required" }, true],
      [{ status: "complete", url: null, payment_status: "unpaid" }, false],
      [{ status: "complete", url: null }, false],
      [{ status: "open", payment_status: "paid" }, false],
    ] as const) {
      const { billing } = harness(() => json(read(overrides)));
      expect((await billing.checkoutSessionContext(SESSION)).paid, JSON.stringify(overrides)).toBe(paid);
    }
  });

  it("a complete or expired session has no hosted page", async () => {
    for (const status of ["complete", "expired"]) {
      const { billing } = harness(() => json(read({ status, url: null })));
      expect((await billing.checkoutSessionContext(SESSION)).hostedUrl, status).toBeNull();
    }
  });

  it("a session naming no tenant or tier of ours is unknown_session", async () => {
    for (const overrides of [{ client_reference_id: null }, { metadata: {} }, { metadata: { tier: "enterprise" } }, { metadata: null }]) {
      const { billing } = harness(() => json(read(overrides)));
      expect((await refusal(() => billing.checkoutSessionContext(SESSION))).kind).toBe("unknown_session");
    }
  });

  it("a cs_live_ id is refused before any request; a live answer under a test key is refused too", async () => {
    const id = harness(() => json(read()));
    expect((await refusal(() => id.billing.checkoutSessionContext("cs_live_x1"))).kind).toBe("live_disabled");
    expect(id.requests).toEqual([]);

    const answer = harness(() => json(read({ livemode: true })));
    expect((await refusal(() => answer.billing.checkoutSessionContext(SESSION))).kind).toBe("live_disabled");
  });

  it("an id that is not a checkout session id is refused before any request", async () => {
    const { billing, requests } = harness(() => json(read()));
    expect((await refusal(() => billing.checkoutSessionContext("../cs_test_x"))).kind).toBe("invalid_request");
    expect(requests).toEqual([]);
  });
});

describe("recentCheckoutsFor: one tenant's sessions from the last 25 hours", () => {
  const NOW_S = 1_760_100_000;
  const session = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    object: "checkout.session",
    livemode: false,
    status: "open",
    url: `https://checkout.stripe.com/c/pay/${id}`,
    created: NOW_S - 600,
    client_reference_id: SLUG,
    metadata: { slug: SLUG, tier: "foundation" },
    ...overrides,
  });
  const page = (data: unknown[], hasMore = false) => json({ object: "list", data, has_more: hasMore });

  it("one GET filtered by created, kept for this slug and a tier of ours only, newest first as Stripe lists them", async () => {
    const { billing, requests } = harness(
      () =>
        page([
          session("cs_test_open1"),
          session("cs_test_other", { client_reference_id: "someone-else" }),
          session("cs_test_paid1", { status: "complete", url: null, payment_status: "paid" }),
          session("cs_test_notier", { metadata: {} }),
        ]),
      { now: () => new Date(NOW_S * 1000) },
    );
    const found = await billing.recentCheckoutsFor(SLUG);
    expect(found.map((c) => [c.sessionId, c.status, c.paid, c.hostedUrl !== null])).toEqual([
      ["cs_test_open1", "open", false, true],
      ["cs_test_paid1", "complete", true, false],
    ]);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.path).toBe("/v1/checkout/sessions");
    expect([...requests[0]!.query]).toEqual([
      ["created[gte]", String(NOW_S - 25 * 3600)],
      ["limit", "100"],
    ]);
  });

  it("pages with starting_after, and refuses rather than guess past five pages", async () => {
    const two = harness((_req, n) => (n === 1 ? page([session("cs_test_p1", { client_reference_id: "someone-else" })], true) : page([session("cs_test_p2")])));
    expect((await two.billing.recentCheckoutsFor(SLUG)).map((c) => c.sessionId)).toEqual(["cs_test_p2"]);
    expect(two.requests[1]!.query.get("starting_after")).toBe("cs_test_p1");

    const endless = harness(() => page([session("cs_test_more", { client_reference_id: "someone-else" })], true));
    expect((await refusal(() => endless.billing.recentCheckoutsFor(SLUG))).kind).toBe("invalid_request");
    expect(endless.requests).toHaveLength(5);
  });

  it("the gate first: a live key with live billing off is refused with no request", async () => {
    const live = harness(() => page([]), { env: { STRIPE_SECRET_KEY: LIVE_KEY } });
    expect((await refusal(() => live.billing.recentCheckoutsFor(SLUG))).kind).toBe("live_disabled");
    expect(live.requests).toEqual([]);
  });
});

describe("hasCompletedCheckout: whether a tenant ever paid (issue #799)", () => {
  const done = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    livemode: false,
    status: "complete",
    payment_status: "paid",
    url: null,
    created: 1_600_000_000,
    client_reference_id: SLUG,
    metadata: { slug: SLUG, tier: "foundation" },
    ...overrides,
  });
  const other = { client_reference_id: "someone-else" };
  const page = (data: unknown[], hasMore = false) => json({ object: "list", data, has_more: hasMore });

  it("one GET with no date limit: an old payment counts, and so does one with no tier or still unpaid", async () => {
    const { billing, requests } = harness(() => page([done("cs_test_other", other), done("cs_test_old")]));
    expect(await billing.hasCompletedCheckout(SLUG, null)).toBe(true);
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual(["GET /v1/checkout/sessions"]);
    expect([...requests[0]!.query]).toEqual([["status", "complete"], ["limit", "100"]]);
    for (const odd of [{ metadata: {} }, { payment_status: "unpaid" }]) {
      expect(await harness(() => page([done("cs_test_odd", odd)])).billing.hasCompletedCheckout(SLUG, null)).toBe(true);
    }
  });

  it("no for another tenant's, an open one, or the one left out", async () => {
    const { billing } = harness(() => page([done("cs_test_other", other), done("cs_test_open", { status: "open" }), done("cs_test_oldPlan")]));
    expect(await billing.hasCompletedCheckout(SLUG, "cs_test_oldPlan")).toBe(false);
    expect(await billing.hasCompletedCheckout(SLUG, null)).toBe(true);
  });

  it("reads the next page, and refuses rather than answer no past five", async () => {
    const two = harness((_req, n) => (n === 1 ? page([done("cs_test_p1", other)], true) : page([done("cs_test_p2")])));
    expect(await two.billing.hasCompletedCheckout(SLUG, null)).toBe(true);
    expect(two.requests[1]!.query.get("starting_after")).toBe("cs_test_p1");
    const endless = harness(() => page([done("cs_test_more", other)], true));
    expect((await refusal(() => endless.billing.hasCompletedCheckout(SLUG, null))).kind).toBe("invalid_request");
    expect(endless.requests).toHaveLength(5);
  });

  it("a Stripe failure or a live key with live billing off is refused, never a no", async () => {
    await refusal(() => harness(() => json({ error: { type: "api_error" } }, 500)).billing.hasCompletedCheckout(SLUG, null));
    const live = harness(() => page([]), { env: { STRIPE_SECRET_KEY: LIVE_KEY } });
    expect((await refusal(() => live.billing.hasCompletedCheckout(SLUG, null))).kind).toBe("live_disabled");
    expect(live.requests).toEqual([]);
  });
});
