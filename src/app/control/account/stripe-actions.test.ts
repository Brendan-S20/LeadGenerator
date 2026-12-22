import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BillingEvent } from "@/lib/providers/billing";

/**
 * The account page's two money actions once Stripe is wired (ADR-0031):
 *
 *   Choose Foundation  uses the Stripe adapter when `checkoutUsesStripe`
 *                      (database backend and a Stripe key), with the account
 *                      page as the return URL from the app's own origin
 *                      helper, and writes no checkout context to disk; files
 *                      mode keeps the fake.
 *   Cancel             goes to whichever provider opened the session: a fake
 *                      `cs_test_fake_` session to the fake, any other to the
 *                      Stripe adapter and its gate (L10-gg6), whatever
 *                      checkout uses now. Issue #52: it schedules the cancel
 *                      at the end of the paid period and fires no event.
 *
 * The real Stripe adapter runs against a scripted `fetch`; no request leaves
 * the process and the key is a fixed fake.
 */

const TEST_KEY = "sk_test_51FAKEkeyForTestsOnly0123456789";
const LIVE_KEY = "sk_live_51FAKEliveKeyNeverReal0123456789";
const PRICE = "price_1TESTfoundation149";
const SLUG = "alpha-roofing";
const STRIPE_SESSION = "cs_test_a1B2realStripe";
const SUB = "sub_1TESTcancel";
const ENDED_AT = 1_760_000_000;

interface Call {
  method: string;
  path: string;
  body: string | null;
}

const state = vi.hoisted(() => ({
  stripe: false,
  env: {} as Record<string, string | undefined>,
  calls: [] as Call[],
  records: {} as Record<string, unknown>,
  handled: [] as unknown[],
  handlerError: null as Error | null,
  fakeCanceled: [] as string[],
  /** Issue #52: the fake's `subscriptions.cancel` calls, and a refusal it should throw. */
  fakeScheduled: [] as { sessionId: string; timing: string }[],
  fakeRefusal: null as Error | null,
  /** Pending invoice items Stripe reports for the customer (L6). */
  pendingItems: [] as { id: string }[],
  /** Whether Stripe already has the subscription set to cancel at period end. */
  cancelAtPeriodEnd: false,
  /** Issue #897: how the cancel's write (POST) or its first read answers. */
  cancelPost: null as null | "timeout" | number,
  cancelRead: null as null | "timeout",
  fakeCreated: [] as string[],
  contextsSaved: [] as string[],
  /** What Stripe's session list answers: this tenant's recent sessions. */
  recent: [] as unknown[],
}));

// Issue #54's phone gate passes here; no-phone-refusal.test.ts covers the refusal.
vi.mock("@/app/_lib/accounts/phone-gate", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/phone-gate")>()),
  tenantHasPhone: async () => true,
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "localhost:3000", "x-forwarded-proto": "http" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => ({ slug: SLUG, accountId: "acct_a", email: "owner@alpha.test" }) }));
vi.mock("@/app/_lib/billing/store", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/store")>()),
  loadSubscription: async (slug: string) => state.records[slug],
}));
vi.mock("@/app/_lib/billing/sale-hold", () => ({ saleHoldOf: async () => ({ held: false }) }));
vi.mock("@/app/_lib/accounts/fact-confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/fact-confirm")>()),
  loadFactsGate: async () => ({ kind: "off" }),
}));
vi.mock("@/app/_lib/sites/store", () => ({ loadProspect: async () => null }));
vi.mock("@/app/_lib/billing/checkout-context", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/checkout-context")>()),
  saveCheckoutContext: (ctx: { sessionId: string }) => void state.contextsSaved.push(ctx.sessionId),
}));
vi.mock("@/app/_lib/billing/webhook", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/webhook")>()),
  handleBillingEvent: async (event: BillingEvent) => {
    state.handled.push(event);
    if (state.handlerError) throw state.handlerError;
    return { applied: true, record: state.records[event.tenantSlug] };
  },
}));
vi.mock("@/app/_lib/billing/bootstrap", () => {
  const fake = {
    async createCheckoutSession(args: { tenantSlug: string }) {
      state.fakeCreated.push(args.tenantSlug);
      return { sessionId: "cs_test_fake_new1", redirectPath: "/checkout/fake/cs_test_fake_new1", live: false };
    },
    async cancelSubscription(sessionId: string) {
      state.fakeCanceled.push(sessionId);
    },
    subscriptions: {
      async cancel(args: { sessionId: string; timing: string }) {
        if (state.fakeRefusal) throw state.fakeRefusal;
        state.fakeScheduled.push(args);
        return { sessionId: args.sessionId, timing: args.timing, effectiveAt: new Date((ENDED_AT + 86_400) * 1000), voidedInvoices: 0, changed: true, test: true };
      },
    },
    onEvent() {},
  };
  return { ensureBillingProvider: () => {}, currentFakeBilling: () => fake, __fake: fake };
});
vi.mock("@/lib/providers", async (orig) => {
  const bootstrap = (await import("@/app/_lib/billing/bootstrap")) as unknown as { __fake: unknown };
  return { ...(await orig<typeof import("@/lib/providers")>()), providers: () => ({ billing: bootstrap.__fake }) };
});
vi.mock("@/lib/providers/billing", async (orig) => {
  const real = await orig<typeof import("@/lib/providers/billing")>();
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const subscription = (overrides: Record<string, unknown> = {}) => ({
    id: SUB,
    object: "subscription",
    livemode: false,
    status: "active",
    cancel_at: null,
    cancel_at_period_end: false,
    canceled_at: null,
    ended_at: null,
    pause_collection: null,
    customer: "cus_PRIVATE",
    items: { object: "list", data: [{ id: "si_1", current_period_end: ENDED_AT + 86_400 }] },
    ...overrides,
  });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    state.calls.push({ method, path: url.pathname, body: typeof init?.body === "string" ? init.body : null });
    if (method === "POST" && url.pathname === "/v1/checkout/sessions") {
      const sent = new URLSearchParams(String(init?.body ?? ""));
      return json({ id: STRIPE_SESSION, object: "checkout.session", livemode: false, mode: "subscription", url: `https://checkout.stripe.com/c/pay/${STRIPE_SESSION}`, client_reference_id: sent.get("client_reference_id") });
    }
    if (method === "GET" && url.pathname === "/v1/checkout/sessions" && url.searchParams.has("created[gte]")) return json({ object: "list", data: state.recent, has_more: false });
    if (method === "GET" && url.pathname === `/v1/checkout/sessions/${STRIPE_SESSION}` && state.cancelRead) throw Object.assign(new Error("slow"), { name: "TimeoutError" });
    if (method === "GET" && url.pathname === `/v1/checkout/sessions/${STRIPE_SESSION}`)
      return json({ id: STRIPE_SESSION, livemode: false, subscription: subscription({ cancel_at_period_end: state.cancelAtPeriodEnd }), customer: "cus_PRIVATE" });
    if (method === "GET" && url.pathname === "/v1/invoiceitems") return json({ object: "list", data: state.pendingItems, has_more: false });
    if (method === "POST" && url.pathname === `/v1/subscriptions/${SUB}` && state.cancelPost !== null) {
      if (state.cancelPost === "timeout") throw Object.assign(new Error("slow"), { name: "TimeoutError" });
      return json({ error: { type: "api_error" } }, state.cancelPost);
    }
    if (method === "POST" && url.pathname === `/v1/subscriptions/${SUB}`) return json(subscription({ cancel_at_period_end: true }));
    if (method === "DELETE" && url.pathname === `/v1/subscriptions/${SUB}`) return json(subscription({ status: "canceled", ended_at: ENDED_AT, canceled_at: ENDED_AT }));
    if (method === "GET" && url.pathname === "/v1/invoices") return json({ object: "list", data: [], has_more: false });
    return json({ error: { type: "invalid_request_error", code: "resource_missing" } }, 404);
  }) as typeof fetch;
  return {
    ...real,
    checkoutUsesStripe: () => state.stripe,
    // The real rule, on this suite's env: Stripe reads the key's gate, files mode the fake's every tier.
    checkoutTierSale: () => real.checkoutTierSale(state.stripe ? { ...state.env, DATA_BACKEND: "postgres" } : state.env),
    stripeBillingProvider: (opts: Parameters<typeof real.stripeBillingProvider>[0] = {}) =>
      real.stripeBillingProvider({ ...opts, env: state.env, fetchImpl, logger: () => {}, sleep: async () => {} }),
  };
});

const { chooseTierAction, cancelAction } = await import("./actions");
const { emptySubscription } = await import("@/app/_lib/billing/store");
const { IllegalTransitionError } = await import("@/app/_lib/billing/state");

async function redirectOf(run: () => Promise<void>): Promise<string> {
  try {
    await run();
  } catch (err) {
    const to = (err as { to?: string }).to;
    if (to) return to;
    throw err;
  }
  throw new Error("the action did not redirect");
}

const foundation = () => {
  const form = new FormData();
  form.set("tier", "foundation");
  return form;
};

beforeEach(() => {
  state.cancelPost = null;
  state.cancelRead = null;
  state.stripe = false;
  state.env = { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_PRICE_FOUNDATION: PRICE };
  state.calls = [];
  state.handled = [];
  state.handlerError = null;
  state.fakeCanceled = [];
  state.fakeScheduled = [];
  state.fakeRefusal = null;
  state.pendingItems = [];
  state.cancelAtPeriodEnd = false;
  state.fakeCreated = [];
  state.contextsSaved = [];
  state.recent = [];
  state.records ={ [SLUG]: { ...emptySubscription(SLUG), state: "claimed" } };
});

describe("chooseTierAction", () => {
  it("on Stripe: opens a test session for Foundation with the account page as the return, and sends the buyer to our summary first", async () => {
    state.stripe = true;
    expect(await redirectOf(() => chooseTierAction(foundation()))).toBe(`/checkout/${STRIPE_SESSION}`);
    // The tenant's recent sessions first (none), then one create.
    expect(state.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /v1/checkout/sessions", "POST /v1/checkout/sessions"]);
    const sent = new URLSearchParams(state.calls[1]!.body ?? "");
    expect(sent.get("client_reference_id")).toBe(SLUG);
    expect(sent.get("line_items[0][price]")).toBe(PRICE);
    expect(sent.get("success_url")).toBe("http://localhost:3000/account?checkout_session={CHECKOUT_SESSION_ID}");
    expect(sent.get("cancel_url")).toBe("http://localhost:3000/account");
    // Stripe's session is the context: nothing is written to disk, and the fake is not used.
    expect(state.contextsSaved).toEqual([]);
    expect(state.fakeCreated).toEqual([]);
  });

  it("on Stripe, any refusal (a live key while live billing is off, no price) lands on the generic error line", async () => {
    state.stripe = true;
    state.env = { STRIPE_SECRET_KEY: LIVE_KEY, STRIPE_PRICE_FOUNDATION: PRICE };
    expect(await redirectOf(() => chooseTierAction(foundation()))).toBe("/account?error=checkout_unavailable");
    expect(state.calls).toEqual([]);
    state.env = { STRIPE_SECRET_KEY: TEST_KEY };
    expect(await redirectOf(() => chooseTierAction(foundation()))).toBe("/account?error=checkout_unavailable");
    // The read ran; no session was created.
    expect(state.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /v1/checkout/sessions"]);
    expect(state.fakeCreated).toEqual([]);
  });

  describe("checkout_unavailable (issue #799)", () => {
    const refuse = async (env: Record<string, string | undefined>) => {
      state.stripe = true;
      state.env = env;
      const logged: string[] = [];
      const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
      try {
        expect(await redirectOf(() => chooseTierAction(foundation()))).toBe("/account?error=checkout_unavailable");
      } finally {
        spy.mockRestore();
      }
      return logged;
    };

    it("logs one line with the event, tenant slug, error kind and refusal code, and nothing else", async () => {
      const logged = await refuse({ STRIPE_SECRET_KEY: LIVE_KEY, STRIPE_PRICE_FOUNDATION: PRICE });
      expect(logged).toHaveLength(1);
      expect(JSON.parse(logged[0]!)).toEqual({ event: "checkout.unavailable", slug: SLUG, kind: "live_disabled", code: null });
    });

    it("the log carries no key, price id, session id, URL or email", async () => {
      const lines = [...(await refuse({ STRIPE_SECRET_KEY: LIVE_KEY, STRIPE_PRICE_FOUNDATION: PRICE })), ...(await refuse({ STRIPE_SECRET_KEY: TEST_KEY }))];
      expect(lines).toHaveLength(2);
      const logged = lines.join("\n");
      for (const secret of [LIVE_KEY, TEST_KEY, "sk_", PRICE, "price_", "cs_", "http", "owner@alpha.test", "@"]) expect(logged).not.toContain(secret);
    });

    it("the code's line is the approved wording, not the generic one", async () => {
      const { renderToStaticMarkup } = await import("react-dom/server");
      const { errorMessage, CHECKOUT_UNAVAILABLE_LINE } = await import("./view");
      const html = renderToStaticMarkup(errorMessage("checkout_unavailable")).replace(/&#x27;/g, "'");
      expect(CHECKOUT_UNAVAILABLE_LINE).toBe("We couldn't start checkout. Nothing was charged. Try again later.");
      expect(html).toContain(CHECKOUT_UNAVAILABLE_LINE);
      expect(html).not.toContain("Something went wrong.");
    });

    it("the other codes are unchanged: the neighbours keep their lines and an unknown code stays generic", async () => {
      const { renderToStaticMarkup } = await import("react-dom/server");
      const { errorMessage, checkoutNotOpenLine } = await import("./view");
      const text = (code: string) => renderToStaticMarkup(errorMessage(code)).replace(/&#x27;/g, "'");
      expect(text("checkout_open")).toContain("A checkout is already open for your account, so we did not start another. It closes within a day. Try again then.");
      expect(text("checkout_not_open")).toContain(checkoutNotOpenLine());
      expect(text("portal_unavailable")).toContain("We couldn't open the card update page. Nothing was changed. Try again later.");
      expect(text("cannot_choose_tier")).toContain("That action isn't available for your subscription's current state.");
      expect(text("totally_unknown")).toContain("Something went wrong.");
    });
  });

  describe("one purchase per tenant (Keeper item 6)", () => {
    const recent = (id: string, overrides: Record<string, unknown> = {}) => ({
      id,
      object: "checkout.session",
      livemode: false,
      status: "open",
      url: `https://checkout.stripe.com/c/pay/${id}`,
      created: Math.floor(Date.now() / 1000) - 300,
      client_reference_id: SLUG,
      metadata: { slug: SLUG, tier: "foundation" },
      ...overrides,
    });

    it("a second Choose Foundation while the plan is active, past due or paused is refused and touches no Stripe session", async () => {
      state.stripe = true;
      // A pause is Stripe's own (pause_collection): the record stays active.
      for (const s of ["active", "past_due"] as const) {
        state.records = { [SLUG]: { ...emptySubscription(SLUG), state: s, tier: "foundation", activeSessionId: STRIPE_SESSION, live: false } };
        expect(await redirectOf(() => chooseTierAction(foundation())), s).toBe("/account?error=cannot_choose_tier");
      }
      expect(state.calls).toEqual([]);
      expect(state.fakeCreated).toEqual([]);
    });

    it("a second Choose Foundation while a session is open reuses it: our summary for that session, and no second create", async () => {
      state.stripe = true;
      state.recent = [recent("cs_test_openAlready")];
      expect(await redirectOf(() => chooseTierAction(foundation()))).toBe("/checkout/cs_test_openAlready");
      expect(state.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /v1/checkout/sessions"]);
      expect(state.calls.some((c) => c.method === "POST")).toBe(false);
    });

    it("an open session that cannot be reused (another tier) is refused with its own line, and no create", async () => {
      state.stripe = true;
      state.recent = [recent("cs_test_openGrowth", { metadata: { slug: SLUG, tier: "growth" } })];
      expect(await redirectOf(() => chooseTierAction(foundation()))).toBe("/account?error=checkout_open");
      expect(state.calls.some((c) => c.method === "POST")).toBe(false);
    });

    it("a paid session the webhook has not applied yet sends the owner to the confirming state, and no create", async () => {
      state.stripe = true;
      state.recent = [recent("cs_test_paidPending", { status: "complete", url: null, payment_status: "paid" })];
      expect(await redirectOf(() => chooseTierAction(foundation()))).toBe("/account?checkout_session=cs_test_paidPending");
      expect(state.calls.some((c) => c.method === "POST")).toBe(false);
    });

    it("a canceled plan's own old session does not block a resubscribe", async () => {
      state.stripe = true;
      state.records = { [SLUG]: { ...emptySubscription(SLUG), state: "canceled", tier: "foundation", activeSessionId: "cs_test_oldPlan", live: false } };
      state.recent = [recent("cs_test_oldPlan", { status: "complete", url: null, payment_status: "paid" })];
      expect(await redirectOf(() => chooseTierAction(foundation()))).toBe(`/checkout/${STRIPE_SESSION}`);
      expect(state.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /v1/checkout/sessions", "POST /v1/checkout/sessions"]);
    });
  });

  it("issue #625: a test key without BILLING_TEST_TIERS_OPEN refuses Growth and Command before any session opens: they are off sale", async () => {
    state.stripe = true;
    state.env = { ...state.env, STRIPE_PRICE_GROWTH: "price_1TESTgrowth299", STRIPE_PRICE_COMMAND: "price_1TESTcommand549" };
    for (const tier of ["growth", "command"]) {
      const form = new FormData();
      form.set("tier", tier);
      expect(await redirectOf(() => chooseTierAction(form))).toBe("/account?error=cannot_choose_tier");
    }
    expect(state.calls.filter((c) => c.method === "POST")).toEqual([]);
  });

  it("a tier off the ladder stays refused before any provider", async () => {
    state.stripe = true;
    const form = new FormData();
    form.set("tier", "enterprise");
    expect(await redirectOf(() => chooseTierAction(form))).toBe("/account?error=invalid_tier");
    expect(state.calls).toEqual([]);
  });

  it("issue #62: a test key with BILLING_TEST_TIERS_OPEN=true opens a Growth test session at STRIPE_PRICE_GROWTH", async () => {
    state.stripe = true;
    state.env = { ...state.env, BILLING_TEST_TIERS_OPEN: "true", STRIPE_PRICE_GROWTH: "price_1TESTgrowth299" };
    const form = new FormData();
    form.set("tier", "growth");
    expect(await redirectOf(() => chooseTierAction(form))).toBe(`/checkout/${STRIPE_SESSION}`);
    const sent = new URLSearchParams(state.calls[1]!.body ?? "");
    expect(sent.get("line_items[0][price]")).toBe("price_1TESTgrowth299");
    expect(sent.get("metadata[tier]")).toBe("growth");
  });

  it("issue #62: a live key refuses a tier off the ladder even with BILLING_TEST_TIERS_OPEN=true and live billing on", async () => {
    state.stripe = true;
    state.env = { STRIPE_SECRET_KEY: LIVE_KEY, BILLING_LIVE_ENABLED: "true", BILLING_TEST_TIERS_OPEN: "true", STRIPE_PRICE_COMMAND: "price_1LIVEcommand549" };
    const form = new FormData();
    form.set("tier", "enterprise");
    expect(await redirectOf(() => chooseTierAction(form))).toBe("/account?error=invalid_tier");
    expect(state.calls).toEqual([]);
  });

  it("files mode keeps the fake: no Stripe request, a fake session and its disk context", async () => {
    state.stripe = false;
    expect(await redirectOf(() => chooseTierAction(foundation()))).toBe("/checkout/fake/cs_test_fake_new1");
    expect(state.calls).toEqual([]);
    expect(state.fakeCreated).toEqual([SLUG]);
    expect(state.contextsSaved).toEqual(["cs_test_fake_new1"]);
  });
});

describe("cancelAction: the provider that opened the session schedules it at the end of the paid period (issue #52)", () => {
  it("a fake session is scheduled through the fake, at period end, even when checkout now uses Stripe", async () => {
    state.stripe = true;
    state.records = { [SLUG]: { ...emptySubscription(SLUG), state: "active", tier: "foundation", activeSessionId: "cs_test_fake_old1", live: false } };
    expect(await redirectOf(() => cancelAction())).toBe("/account?cancel=scheduled");
    expect(state.fakeScheduled).toEqual([{ sessionId: "cs_test_fake_old1", timing: "at_period_end" }]);
    expect(state.fakeCanceled).toEqual([]);
    expect(state.calls).toEqual([]);
    expect(state.handled).toEqual([]);
  });

  it("a Stripe session is set to cancel_at_period_end at Stripe, and no event moves the record", async () => {
    state.stripe = false;
    state.records = { [SLUG]: { ...emptySubscription(SLUG), state: "active", tier: "foundation", activeSessionId: STRIPE_SESSION, live: false } };
    expect(await redirectOf(() => cancelAction())).toBe("/account?cancel=scheduled");
    expect(state.fakeScheduled).toEqual([]);
    expect(state.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      `GET /v1/checkout/sessions/${STRIPE_SESSION}`,
      "GET /v1/invoiceitems",
      `POST /v1/subscriptions/${SUB}`,
    ]);
    expect(state.calls.some((c) => c.method === "DELETE")).toBe(false);
    expect(new URLSearchParams(state.calls.at(-1)!.body ?? "").get("cancel_at_period_end")).toBe("true");
    // The record stays active and the site up; customer.subscription.deleted at the period end cancels it.
    expect(state.handled).toEqual([]);
  });

  it.each([
    ["a timeout on the write", "timeout" as const],
    ["a 500 on the write", 500],
    ["a 409 on the write", 409],
    ["a 429 on the write", 429],
  ])("issue #897: %s may have landed, so the page is never told nothing changed", async (_name, answer) => {
    state.cancelPost = answer;
    state.records = { [SLUG]: { ...emptySubscription(SLUG), state: "active", tier: "foundation", activeSessionId: STRIPE_SESSION, live: false } };
    expect(await redirectOf(() => cancelAction())).toBe("/account?error=cancel_unknown");
  });

  it("issue #897: Stripe refusing the write outright, or a read failing before it, changed nothing", async () => {
    state.records = { [SLUG]: { ...emptySubscription(SLUG), state: "active", tier: "foundation", activeSessionId: STRIPE_SESSION, live: false } };
    state.cancelPost = 400;
    expect(await redirectOf(() => cancelAction())).toBe("/account?error=cancel_failed");
    state.cancelPost = null;
    state.cancelRead = "timeout";
    state.calls = [];
    expect(await redirectOf(() => cancelAction())).toBe("/account?error=cancel_failed");
    expect(state.calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("a past due plan schedules the same way", async () => {
    state.records = { [SLUG]: { ...emptySubscription(SLUG), state: "past_due", tier: "foundation", activeSessionId: STRIPE_SESSION, live: false } };
    expect(await redirectOf(() => cancelAction())).toBe("/account?cancel=scheduled");
    expect(state.handled).toEqual([]);
  });

  it("a repeat click on a scheduled cancel changes nothing at Stripe and still lands on the scheduled page", async () => {
    state.cancelAtPeriodEnd = true;
    state.records = { [SLUG]: { ...emptySubscription(SLUG), state: "active", tier: "foundation", activeSessionId: STRIPE_SESSION, live: false } };
    expect(await redirectOf(() => cancelAction())).toBe("/account?cancel=scheduled");
    expect(state.calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("pending charges at Stripe: nothing changes and the page gets its own line, not a generic failure", async () => {
    state.pendingItems = [{ id: "ii_1pending" }];
    state.records = { [SLUG]: { ...emptySubscription(SLUG), state: "active", tier: "foundation", activeSessionId: STRIPE_SESSION, live: false } };
    expect(await redirectOf(() => cancelAction())).toBe("/account?error=cancel_pending_charges");
    expect(state.calls.some((c) => c.method === "POST")).toBe(false);
    expect(state.handled).toEqual([]);
  });

  it("pending charges through the fake land on the same line", async () => {
    state.stripe = true;
    const { BillingError } = await import("@/lib/providers/billing");
    state.fakeRefusal = new BillingError("invalid_request", "pending", { code: "pending_charges" });
    state.records = { [SLUG]: { ...emptySubscription(SLUG), state: "active", tier: "foundation", activeSessionId: "cs_test_fake_old1", live: false } };
    expect(await redirectOf(() => cancelAction())).toBe("/account?error=cancel_pending_charges");
  });

  it("a plan Stripe already has as canceled is its own outcome", async () => {
    state.stripe = true;
    const { BillingError } = await import("@/lib/providers/billing");
    state.fakeRefusal = new BillingError("invalid_request", "canceled", { code: "subscription_canceled" });
    state.records = { [SLUG]: { ...emptySubscription(SLUG), state: "active", tier: "foundation", activeSessionId: "cs_test_fake_old1", live: false } };
    expect(await redirectOf(() => cancelAction())).toBe("/account?error=cancel_already");
  });

  it("a refusal at Stripe (a live key while live billing is off) changes nothing and lands on an error line", async () => {
    state.env = { STRIPE_SECRET_KEY: LIVE_KEY };
    state.records = { [SLUG]: { ...emptySubscription(SLUG), state: "active", tier: "foundation", activeSessionId: STRIPE_SESSION, live: false } };
    expect(await redirectOf(() => cancelAction())).toBe("/account?error=cancel_failed");
    expect(state.calls).toEqual([]);
    expect(state.handled).toEqual([]);
  });
});
