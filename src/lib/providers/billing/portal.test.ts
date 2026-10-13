/**
 * The card update portal (INV-28 L10-gg5), on both adapters. Pins the exact
 * requests the Stripe adapter makes (method, path, query, form body, pinned
 * version, idempotency key only on the POST), the lifecycle's gate unchanged,
 * the portal configuration check (card update on; cancel, plan switch and
 * customer update off), the return URL rules, the selector, and that neither
 * the portal URL (it carries a secret), the customer id nor the key reaches a
 * log line or an error.
 */

import { describe, expect, it } from "vitest";
import { isBillingError, type BillingError } from "./errors";
import { fakeBillingProvider } from "./fake";
import type { BillingLogRecord } from "./log";
import { assertReturnUrl, controlDomainOf, DEFAULT_CONTROL_DOMAIN, portalMisconfiguration } from "./portal";
import { billingPortalFromEnv } from "./select";
import { STRIPE_API_VERSION, stripeBillingProvider, type StripeBillingOptions } from "./stripe";

const TEST_KEY = "sk_test_51FAKEkeyForTestsOnly0123456789";
const LIVE_KEY = "sk_live_51FAKEliveKeyNeverReal0123456789";
const SESSION = "cs_test_a1B2c3D4";
const LIVE_SESSION = "cs_live_a1B2c3D4";
const CUSTOMER = "cus_PRIVATEcustomer";
const CONFIG = "bpc_DEFAULTconfig";
const PINNED = "bpc_PINNEDconfig";
const PORTAL_URL = "https://billing.stripe.com/p/session/test_SECRETportalToken123";
const RETURN = "https://customerready.app/account?from=portal";

interface Req {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: string | null;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function checkout(overrides: Record<string, unknown> = {}) {
  return { id: SESSION, object: "checkout.session", livemode: false, subscription: "sub_1TEST", customer: CUSTOMER, customer_details: { email: "owner@private.example", name: "Owner Name" }, ...overrides };
}

function configuration(overrides: { id?: string; active?: boolean; livemode?: boolean; features?: Record<string, unknown> } = {}) {
  return {
    id: overrides.id ?? CONFIG,
    object: "billing_portal.configuration",
    active: overrides.active ?? true,
    is_default: true,
    livemode: overrides.livemode ?? false,
    features: {
      customer_update: { allowed_updates: [], enabled: false },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true, payment_method_configuration: null },
      subscription_cancel: { enabled: false, mode: "at_period_end", proration_behavior: "none", cancellation_reason: { enabled: false, options: [] } },
      subscription_update: { default_allowed_updates: [], enabled: false, proration_behavior: "none" },
      ...overrides.features,
    },
  };
}

function portalAnswer(overrides: Record<string, unknown> = {}) {
  return { id: "bps_1TESTportal", object: "billing_portal.session", configuration: CONFIG, customer: CUSTOMER, livemode: false, return_url: RETURN, url: PORTAL_URL, ...overrides };
}

type Handler = (req: Req, n: number) => Response | Promise<Response>;

/** A Stripe that answers the three portal calls; `over` replaces any of them. */
function world(over: { checkout?: unknown; config?: unknown; list?: unknown[]; pinned?: Response; portal?: (req: Req, n: number) => Response } = {}): Handler {
  return (req, n) => {
    if (req.method === "GET" && req.path === `/v1/checkout/sessions/${SESSION}`) return json(over.checkout ?? checkout());
    if (req.method === "GET" && req.path === "/v1/billing_portal/configurations") return json({ object: "list", data: over.list ?? [over.config ?? configuration()], has_more: false });
    if (req.method === "GET" && req.path === `/v1/billing_portal/configurations/${PINNED}`) return over.pinned ?? json(configuration({ id: PINNED }));
    if (req.method === "POST" && req.path === "/v1/billing_portal/sessions") return over.portal ? over.portal(req, n) : json(portalAnswer({ configuration: new URLSearchParams(req.body ?? "").get("configuration") }));
    return json({ error: { code: "unexpected" } }, 400);
  };
}

function harness(handler: Handler, options: Partial<StripeBillingOptions> = {}) {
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
    env: { STRIPE_SECRET_KEY: TEST_KEY },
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
  const error = await run().then(
    () => null,
    (e: unknown) => e,
  );
  expect(isBillingError(error)).toBe(true);
  return error as BillingError;
}

const posts = (requests: Req[]) => requests.filter((r) => r.method !== "GET");

describe("Stripe portal session: the request shape", () => {
  it("reads the session, reads the default configuration, then POSTs exactly customer, return_url and the checked configuration", async () => {
    const { billing, requests } = harness(world());
    const result = await billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN });
    expect(result).toEqual({ url: PORTAL_URL, test: true });

    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      `GET /v1/checkout/sessions/${SESSION}`,
      "GET /v1/billing_portal/configurations",
      "POST /v1/billing_portal/sessions",
    ]);
    expect([...requests[0]!.query]).toEqual([]);
    expect([...requests[1]!.query]).toEqual([
      ["is_default", "true"],
      ["limit", "1"],
    ]);
    const post = requests[2]!;
    expect(post.body).toBe(new URLSearchParams([["customer", CUSTOMER], ["return_url", RETURN], ["configuration", CONFIG]]).toString());
    expect(post.headers.get("content-type")).toBe("application/x-www-form-urlencoded");
    for (const r of requests) {
      expect(r.headers.get("stripe-version")).toBe(STRIPE_API_VERSION);
      expect(r.headers.get("authorization")).toBe(`Bearer ${TEST_KEY}`);
      expect(r.headers.get("idempotency-key")).toBe(r.method === "POST" ? "idem-1" : null);
    }
  });

  it("STRIPE_PORTAL_CONFIGURATION_ID pins the configuration: read by id, and that id is the one sent", async () => {
    const { billing, requests } = harness(world(), { env: { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_PORTAL_CONFIGURATION_ID: ` ${PINNED} ` } });
    await billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN });
    expect(requests[1]!.path).toBe(`/v1/billing_portal/configurations/${PINNED}`);
    expect(new URLSearchParams(requests[2]!.body ?? "").get("configuration")).toBe(PINNED);
  });

  it("an expanded customer object is read by id", async () => {
    const { billing, requests } = harness(world({ checkout: checkout({ customer: { id: CUSTOMER, email: "owner@private.example" } }) }));
    await billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN });
    expect(new URLSearchParams(requests[2]!.body ?? "").get("customer")).toBe(CUSTOMER);
  });

  it("429 then 200 on the POST: retried under the SAME idempotency key", async () => {
    let tries = 0;
    const { billing, requests } = harness(world({ portal: () => (++tries === 1 ? json({ error: { code: "rate_limit" } }, 429) : json(portalAnswer())) }));
    await billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN });
    const sent = posts(requests);
    expect(sent).toHaveLength(2);
    expect(sent.map((r) => r.headers.get("idempotency-key"))).toEqual(["idem-1", "idem-1"]);
  });
});

describe("Stripe portal session: the lifecycle's gate, unchanged", () => {
  it("no usable key: not_configured, no request", async () => {
    for (const env of [{}, { STRIPE_SECRET_KEY: "" }, { STRIPE_SECRET_KEY: "pk_test_publishable123" }]) {
      const { billing, requests } = harness(world(), { env });
      const error = await refusal(() => billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN }));
      expect(error.kind).toBe("not_configured");
      expect(error.message).not.toContain("pk_test_");
      expect(requests).toHaveLength(0);
    }
  });

  it("a live key is refused live_disabled unless BILLING_LIVE_ENABLED is exactly true (trimmed)", async () => {
    for (const flag of [undefined, "", "TRUE", "1", "yes", "true1"]) {
      const { billing, requests } = harness(world(), { env: { STRIPE_SECRET_KEY: LIVE_KEY, BILLING_LIVE_ENABLED: flag } });
      const error = await refusal(() => billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN }));
      expect(error.kind, String(flag)).toBe("live_disabled");
      expect(requests).toHaveLength(0);
    }
    const on = harness(world({ checkout: checkout({ livemode: true }), config: configuration({ livemode: true }), portal: () => json(portalAnswer({ livemode: true })) }), {
      env: { STRIPE_SECRET_KEY: LIVE_KEY, BILLING_LIVE_ENABLED: " true " },
    });
    expect(await on.billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN })).toEqual({ url: PORTAL_URL, test: false });
  });

  it("under a test key, a cs_live_ id, a live session, a live configuration or a live portal answer is refused live_disabled; nothing is handed out", async () => {
    const byId = harness(world());
    expect((await refusal(() => byId.billing.subscriptions.portalSession({ sessionId: LIVE_SESSION, returnUrl: RETURN }))).kind).toBe("live_disabled");
    expect(byId.requests).toHaveLength(0);

    const liveSession = harness(world({ checkout: checkout({ livemode: true }) }));
    expect((await refusal(() => liveSession.billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN }))).kind).toBe("live_disabled");
    expect(liveSession.requests).toHaveLength(1);

    const liveConfig = harness(world({ config: configuration({ livemode: true }) }));
    expect((await refusal(() => liveConfig.billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN }))).kind).toBe("live_disabled");
    expect(posts(liveConfig.requests)).toHaveLength(0);

    const liveAnswer = harness(world({ portal: () => json(portalAnswer({ livemode: true })) }));
    expect((await refusal(() => liveAnswer.billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN }))).kind).toBe("live_disabled");
  });

  it("a malformed session id is invalid_request, an unknown session is unknown_session, a session with no customer is no_customer; no POST", async () => {
    const bad = harness(world());
    for (const sessionId of ["", "sub_123", "cs_test_a/../b", "cs_test_a?x=1"]) {
      expect((await refusal(() => bad.billing.subscriptions.portalSession({ sessionId, returnUrl: RETURN }))).kind).toBe("invalid_request");
    }
    expect(bad.requests).toHaveLength(0);

    const unknown = harness(() => json({ error: { code: "resource_missing" } }, 404));
    expect((await refusal(() => unknown.billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN }))).kind).toBe("unknown_session");

    for (const customer of [null, undefined]) {
      const none = harness(world({ checkout: checkout({ customer }) }));
      const error = await refusal(() => none.billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN }));
      expect([error.kind, error.code]).toEqual(["invalid_request", "no_customer"]);
      expect(posts(none.requests)).toHaveLength(0);
    }
  });
});

describe("Stripe portal session: the configuration allows a card update and nothing else", () => {
  const cases: [string, Parameters<typeof world>[0]][] = [
    ["cancel on", { config: configuration({ features: { subscription_cancel: { enabled: true, mode: "immediately" } } }) }],
    ["plan switch on", { config: configuration({ features: { subscription_update: { enabled: true, default_allowed_updates: ["price"] } } }) }],
    ["customer update on", { config: configuration({ features: { customer_update: { enabled: true, allowed_updates: ["email"] } } }) }],
    ["card update off", { config: configuration({ features: { payment_method_update: { enabled: false } } }) }],
    ["a pause feature on", { config: configuration({ features: { subscription_pause: { enabled: true } } }) }],
    ["a feature Stripe adds later, on", { config: configuration({ features: { some_future_feature: { enabled: true } } }) }],
    ["inactive", { config: configuration({ active: false }) }],
    ["no default configuration", { list: [] }],
  ];
  for (const [name, over] of cases) {
    it(`${name}: not_configured, code portal_misconfigured, no portal session created`, async () => {
      const { billing, requests } = harness(world(over));
      const error = await refusal(() => billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN }));
      expect([error.kind, error.code]).toEqual(["not_configured", "portal_misconfigured"]);
      expect(posts(requests)).toHaveLength(0);
    });
  }

  it("a pinned id that is not a bpc_ id refuses before any request; a pinned id Stripe does not know refuses before the POST", async () => {
    const malformed = harness(world(), { env: { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_PORTAL_CONFIGURATION_ID: "default" } });
    const first = await refusal(() => malformed.billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN }));
    expect([first.kind, first.code]).toEqual(["not_configured", "portal_misconfigured"]);
    expect(malformed.requests).toHaveLength(0);

    const missing = harness(world({ pinned: json({ error: { code: "resource_missing" } }, 404) }), { env: { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_PORTAL_CONFIGURATION_ID: PINNED } });
    const second = await refusal(() => missing.billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN }));
    expect([second.kind, second.code]).toEqual(["not_configured", "portal_misconfigured"]);
    expect(posts(missing.requests)).toHaveLength(0);
  });

  it("the happy path tolerates invoice history on and any other feature present but off", async () => {
    const { billing, requests } = harness(world({ config: configuration({ features: { invoice_history: { enabled: true }, subscription_pause: { enabled: false }, some_future_feature: { enabled: false } } }) }));
    expect(await billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN })).toEqual({ url: PORTAL_URL, test: true });
    expect(posts(requests)).toHaveLength(1);
  });

  it("a configuration read that fails refuses: the error surfaces and no session is created", async () => {
    for (const status of [503, 401, 400]) {
      const { billing, requests } = harness((req, n) => (req.path.startsWith("/v1/billing_portal/configurations") ? json({ error: { type: "api_error" } }, status) : world()(req, n)));
      const error = await refusal(() => billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN }));
      expect(["upstream", "unauthorized", "invalid_request"]).toContain(error.kind);
      expect(posts(requests)).toHaveLength(0);
    }
  });

  it("a configuration answer missing a checked feature is malformed_response, never read as off", async () => {
    const config = configuration();
    delete (config.features as Record<string, unknown>).subscription_cancel;
    const { billing, requests } = harness(world({ config }));
    expect((await refusal(() => billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN }))).kind).toBe("malformed_response");
    expect(posts(requests)).toHaveLength(0);
  });

  it("a portal opened under another configuration, or with a non-https URL, is not handed out", async () => {
    const other = harness(world({ portal: () => json(portalAnswer({ configuration: "bpc_SOMEotherConfig" })) }));
    expect((await refusal(() => other.billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN }))).code).toBe("portal_misconfigured");
    const plain = harness(world({ portal: () => json(portalAnswer({ url: "http://billing.stripe.com/p/session/x" })) }));
    expect((await refusal(() => plain.billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN }))).kind).toBe("malformed_response");
  });

  it("portalMisconfiguration names every wrong setting and passes exactly the card-update-only shape", () => {
    expect(portalMisconfiguration({ paymentMethodUpdate: true, subscriptionCancel: false, subscriptionUpdate: false, customerUpdate: false, otherEnabled: [] })).toBeNull();
    const all = portalMisconfiguration({ paymentMethodUpdate: false, subscriptionCancel: true, subscriptionUpdate: true, customerUpdate: true, otherEnabled: ["subscription_pause", "Weird <b>"] }) ?? "";
    for (const part of ["payment method update", "cancel subscriptions", "switch plans", "customer information", "subscription_pause", "an unrecognized feature"]) expect(all).toContain(part);
    expect(all).not.toContain("<b>");
  });
});

describe("the return URL: https on the control domain, or localhost in test mode only", () => {
  const refused = [
    "",
    "   ",
    "/account",
    "account",
    "http://customerready.app/account",
    // The retired `app.` host, www, and a tenant host under the same root
    // are none of them the control domain.
    "https://app.customerready.app/account",
    "https://www.customerready.app/account",
    "https://vandenberg-roofing.customerready.app/account",
    "https://evil-customerready.app/account",
    "https://customerready.app.evil.example/account",
    "https://x.app.customerready.app/account",
    "https://customerready.app:8443/account",
    "https://user:pass@customerready.app/account",
    "javascript:alert(1)",
    "ftp://localhost/account",
    `https://customerready.app/${"a".repeat(2048)}`,
  ];

  it("each refused URL is invalid_request before any request, and the message does not echo it", async () => {
    for (const returnUrl of refused) {
      const { billing, requests } = harness(world());
      const error = await refusal(() => billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl }));
      expect(error.kind, returnUrl).toBe("invalid_request");
      if (returnUrl.trim() !== "") expect(error.message).not.toContain(returnUrl);
      expect(requests).toHaveLength(0);
    }
    const { billing } = harness(world());
    expect((await refusal(() => billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: 42 as unknown as string }))).kind).toBe("invalid_request");
  });

  it("localhost is accepted under a test key and refused under a live key even with live billing on", async () => {
    for (const returnUrl of ["http://localhost:3000/account", "https://127.0.0.1:3000/account", "http://[::1]:3000/account"]) {
      const test = harness(world());
      await test.billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl });
      expect(new URLSearchParams(posts(test.requests)[0]!.body ?? "").get("return_url")).toBe(returnUrl);

      const live = harness(world(), { env: { STRIPE_SECRET_KEY: LIVE_KEY, BILLING_LIVE_ENABLED: "true" } });
      expect((await refusal(() => live.billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl }))).kind).toBe("invalid_request");
      expect(live.requests).toHaveLength(0);
    }
  });

  it("CONTROL_DOMAIN moves the allowed host; the default is customerready.app; the host compares case-insensitively", async () => {
    const moved = harness(world(), { env: { STRIPE_SECRET_KEY: TEST_KEY, CONTROL_DOMAIN: "control.example.test" } });
    await moved.billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: "https://control.example.test/account" });
    expect((await refusal(() => moved.billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN }))).kind).toBe("invalid_request");
    expect(assertReturnUrl("https://CustomerReady.APP/account", { controlDomain: "customerready.app", allowLocalhost: false })).toBe("https://customerready.app/account");
  });

  it("the bare domain is accepted with CONTROL_DOMAIN unset, blank, or set to it (2026-09-29, docs/12)", async () => {
    expect(DEFAULT_CONTROL_DOMAIN).toBe("customerready.app");
    for (const env of [{}, { CONTROL_DOMAIN: "" }, { CONTROL_DOMAIN: "customerready.app" }]) {
      expect(controlDomainOf(env), JSON.stringify(env)).toBe("customerready.app");
      const { billing, requests } = harness(world(), { env: { STRIPE_SECRET_KEY: TEST_KEY, ...env } });
      await billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN });
      expect(new URLSearchParams(posts(requests)[0]!.body ?? "").get("return_url")).toBe(RETURN);
      const old = harness(world(), { env: { STRIPE_SECRET_KEY: TEST_KEY, ...env } });
      expect((await refusal(() => old.billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: "https://app.customerready.app/account" }))).kind).toBe("invalid_request");
      expect(old.requests).toHaveLength(0);
    }
  });
});

describe("what the portal logs", () => {
  it("no key, no portal URL, no customer id, no return URL and no customer detail reaches a log line or an error", async () => {
    const logs: BillingLogRecord[] = [];
    const { billing } = harness(world({ portal: (req, n) => (n < 4 ? json({ error: { code: "api_error", message: `boom ${CUSTOMER}` } }, 500) : json(portalAnswer())) }), { logger: (r) => logs.push(r) });
    await billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN });
    const bad = harness(world({ config: configuration({ features: { subscription_cancel: { enabled: true } } }) }), { logger: (r) => logs.push(r) });
    const error = await refusal(() => bad.billing.subscriptions.portalSession({ sessionId: SESSION, returnUrl: RETURN }));
    const text = JSON.stringify(logs) + error.message;
    for (const secret of [TEST_KEY, "SECRETportalToken", CUSTOMER, "owner@private.example", "Owner Name", "from=portal", "boom"]) expect(text).not.toContain(secret);
    expect(logs.some((r) => r.op === "createPortalSession" && r.event === "billing.retry")).toBe(true);
  });
});

describe("the fake portal", () => {
  async function completed() {
    const fake = fakeBillingProvider({ logger: () => {}, controlDomain: "customerready.app" });
    fake.onEvent(() => {});
    const { sessionId } = await fake.createCheckoutSession({ tenantSlug: "woodward-plumbing", tier: "foundation" });
    return { fake, sessionId };
  }

  it("answers a deterministic local path, test true, and changes nothing about the subscription", async () => {
    const { fake, sessionId } = await completed();
    await fake.completeCheckout(sessionId);
    await fake.failPayment(sessionId);
    const first = await fake.subscriptions.portalSession({ sessionId, returnUrl: RETURN });
    const second = await fake.subscriptions.portalSession({ sessionId, returnUrl: "http://localhost:3000/account" });
    expect(first).toEqual({ url: `/billing/fake-portal/${sessionId}`, test: true });
    expect(second).toEqual(first);
    const after = await fake.subscriptions.inspect({ sessionId });
    expect([after.status, after.paused, after.cancelScheduled]).toEqual(["past_due", false, false]);
  });

  it("checks the return URL exactly as Stripe's adapter does, before the session lookup", async () => {
    const { fake, sessionId } = await completed();
    await fake.completeCheckout(sessionId);
    for (const returnUrl of ["https://evil.example/account", "http://customerready.app/account", "https://app.customerready.app/account", "/account"]) {
      expect((await refusal(() => fake.subscriptions.portalSession({ sessionId, returnUrl }))).kind).toBe("invalid_request");
    }
    expect((await refusal(() => fake.subscriptions.portalSession({ sessionId: "cs_test_fake_nope", returnUrl: "https://evil.example/" }))).kind).toBe("invalid_request");
  });

  it("an open session has no customer (no_customer); an unknown one is unknown_session; a bad id is invalid_request", async () => {
    const { fake, sessionId } = await completed();
    const open = await refusal(() => fake.subscriptions.portalSession({ sessionId, returnUrl: RETURN }));
    expect([open.kind, open.code]).toEqual(["invalid_request", "no_customer"]);
    expect((await refusal(() => fake.subscriptions.portalSession({ sessionId: "cs_test_fake_nope", returnUrl: RETURN }))).kind).toBe("unknown_session");
    expect((await refusal(() => fake.subscriptions.portalSession({ sessionId: "nope", returnUrl: RETURN }))).kind).toBe("invalid_request");
  });
});

describe("billingPortalFromEnv", () => {
  const fake = fakeBillingProvider({ logger: () => {} });
  const devFallback = () => fake.subscriptions;
  const noFetch = (() => {
    throw new Error("no request may be made");
  }) as unknown as typeof fetch;

  it("files-mode dev with no key gets the fake it was handed", () => {
    expect(billingPortalFromEnv({}, devFallback)).toBe(fake.subscriptions);
    expect(billingPortalFromEnv({ DATA_BACKEND: "files" }, devFallback)).toBe(fake.subscriptions);
  });

  it("postgres mode with no key never gets the fake: not_configured, no request", async () => {
    const portal = billingPortalFromEnv({ DATA_BACKEND: "postgres" }, devFallback, { fetchImpl: noFetch });
    expect(portal).not.toBe(fake.subscriptions);
    await expect(portal.portalSession({ sessionId: SESSION, returnUrl: RETURN })).rejects.toSatisfy((e: unknown) => isBillingError(e) && e.kind === "not_configured");
  });

  it("a live key selects Stripe, whose gate refuses it without BILLING_LIVE_ENABLED", async () => {
    const portal = billingPortalFromEnv({ STRIPE_SECRET_KEY: "sk_live_abc123" }, devFallback, { fetchImpl: noFetch });
    await expect(portal.portalSession({ sessionId: SESSION, returnUrl: RETURN })).rejects.toSatisfy((e: unknown) => isBillingError(e) && e.kind === "live_disabled");
  });
});
