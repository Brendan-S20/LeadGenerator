import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureTenant, useStoreBackend } from "@/app/_lib/testing/store-backend";

/**
 * Issue #38, the checkout side, against the real subscription store (files,
 * or the in-memory database fake on a postgres-backend run):
 *
 *   One plan per business. A tenant whose business (same owner email, case
 *   and spaces aside) already holds an active or past-due plan on another
 *   tenant cannot open a checkout, on Stripe or on the fake, and cannot go on
 *   to pay a session it opened earlier.
 *
 *   One Stripe session per click storm. Two Choose Foundation requests at the
 *   same moment both read no open session and both create; the derived
 *   Idempotency-Key makes the scripted Stripe answer both with one session.
 *   The fake behaves as Stripe documents: a key still in flight answers 409,
 *   a finished key answers its saved response. Without the key the same fake
 *   opens two sessions, so the test is not vacuous.
 *
 * No request leaves the process and the key is a fixed test key.
 */

const TEST_KEY = "sk_test_51FAKEkeyForTestsOnly0123456789";
const PRICE = "price_1TESTfoundation149";
const MINE = "bravo-roofing";
const OTHER = "bravo-roofing-preview";
const EMAIL = "owner@bravo.test";

interface StripeSession {
  id: string;
  slug: string;
  tier: string;
  created: number;
}

const state = vi.hoisted(() => ({
  stripe: true,
  env: {} as Record<string, string | undefined>,
  session: { slug: "bravo-roofing", accountId: "acct_b", email: "owner@bravo.test" },
  fakeCreated: [] as string[],
  context: null as null | { sessionId: string; tenantSlug: string; tier: string; live: boolean; hostedUrl: string; createdAt: string },
  stripeApi: {
    sessions: [] as StripeSession[],
    saved: new Map<string, unknown>(),
    inFlight: new Set<string>(),
    keys: [] as (string | null)[],
    conflicts: 0,
    next: 0,
  },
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
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => state.session }));
vi.mock("@/app/_lib/billing/sale-hold", () => ({ saleHoldOf: async () => ({ held: false }) }));
vi.mock("@/app/_lib/accounts/fact-confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/fact-confirm")>()),
  loadFactsGate: async () => ({ kind: "off" }),
}));
vi.mock("@/app/_lib/sites/store", () => ({ loadProspect: async () => null }));
vi.mock("@/app/_lib/billing/checkout-context", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/checkout-context")>()),
  saveCheckoutContext: () => {},
  checkoutContextForAccount: () => null,
  stripeCheckoutContextForAccount: async () => state.context,
}));
vi.mock("@/app/_lib/billing/bootstrap", () => {
  const fake = {
    async createCheckoutSession(args: { tenantSlug: string }) {
      state.fakeCreated.push(args.tenantSlug);
      return { sessionId: "cs_test_fake_new1", redirectPath: "/checkout/fake/cs_test_fake_new1", live: false };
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
  const tick = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const api = state.stripeApi;
  const asListed = (s: StripeSession) => ({
    id: s.id,
    object: "checkout.session",
    livemode: false,
    status: "open",
    payment_status: "unpaid",
    url: `https://checkout.stripe.com/c/pay/${s.id}`,
    created: s.created,
    client_reference_id: s.slug,
    metadata: { slug: s.slug, tier: s.tier },
  });
  /** Stripe, scripted: the session list and the create, with Stripe's idempotency rules. */
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "GET" && url.pathname === "/v1/checkout/sessions") {
      await tick(5);
      return json({ object: "list", data: api.sessions.map(asListed), has_more: false });
    }
    if (method === "POST" && url.pathname === "/v1/checkout/sessions") {
      const key = new Headers(init?.headers).get("idempotency-key");
      api.keys.push(key);
      if (key !== null && api.saved.has(key)) return json(api.saved.get(key));
      if (key !== null && api.inFlight.has(key)) {
        api.conflicts += 1;
        return json({ error: { type: "idempotency_error", code: "idempotency_key_in_use" } }, 409);
      }
      if (key !== null) api.inFlight.add(key);
      await tick(20);
      const sent = new URLSearchParams(String(init?.body ?? ""));
      api.next += 1;
      const session: StripeSession = { id: `cs_test_created${api.next}`, slug: sent.get("client_reference_id") ?? "", tier: sent.get("metadata[tier]") ?? "", created: Math.floor(Date.now() / 1000) };
      api.sessions.push(session);
      const body = { id: session.id, object: "checkout.session", livemode: false, mode: "subscription", url: `https://checkout.stripe.com/c/pay/${session.id}`, client_reference_id: session.slug };
      if (key !== null) {
        api.saved.set(key, body);
        api.inFlight.delete(key);
      }
      return json(body);
    }
    return json({ error: { type: "invalid_request_error", code: "resource_missing" } }, 404);
  }) as typeof fetch;
  return {
    ...real,
    checkoutUsesStripe: () => state.stripe,
    stripeBillingProvider: (opts: Parameters<typeof real.stripeBillingProvider>[0] = {}) =>
      real.stripeBillingProvider({ ...opts, env: state.env, fetchImpl, logger: () => {}, sleep: () => tick(15), random: () => 1 }),
  };
});

const { chooseTierAction } = await import("./actions");
const { continueToPaymentAction } = await import("@/app/control/checkout/actions");
const { emptySubscription, loadSubscription, overwriteSubscription } = await import("@/app/_lib/billing/store");
const billing = await import("@/lib/providers/billing");

useStoreBackend();

let dir: string;
let savedDir: string | undefined;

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

async function seed(slug: string, record: Partial<Awaited<ReturnType<typeof loadSubscription>>>): Promise<void> {
  await ensureTenant(slug);
  await overwriteSubscription({ ...emptySubscription(slug), ...record });
}

beforeEach(async () => {
  savedDir = process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR;
  dir = mkdtempSync(join(tmpdir(), "northlight-business-checkout-"));
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = dir;
  state.stripe = true;
  state.env = { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_PRICE_FOUNDATION: PRICE };
  state.session = { slug: MINE, accountId: "acct_b", email: EMAIL };
  state.fakeCreated = [];
  state.context = null;
  state.stripeApi.sessions = [];
  state.stripeApi.saved = new Map();
  state.stripeApi.inFlight = new Set();
  state.stripeApi.keys = [];
  state.stripeApi.conflicts = 0;
  state.stripeApi.next = 0;
  await seed(MINE, { state: "claimed", ownerEmail: EMAIL, claimedAt: "2026-10-01T00:00:00.000Z" });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  if (savedDir === undefined) delete process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR;
  else process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = savedDir;
});

describe("one plan per business (issue #38)", () => {
  const otherWithPlan = (planState: "active" | "past_due" | "canceled" | "claimed", ownerEmail = EMAIL) =>
    seed(OTHER, { state: planState, ownerEmail, tier: "foundation", activeSessionId: "cs_test_otherPlan", live: false });

  it("refuses checkout when another tenant with the same owner email has an active or past-due plan, and calls no Stripe", async () => {
    for (const planState of ["active", "past_due"] as const) {
      await otherWithPlan(planState);
      expect(await redirectOf(() => chooseTierAction(foundation())), planState).toBe("/account?error=cannot_choose_tier");
    }
    expect(state.stripeApi.keys).toEqual([]);
    expect(state.stripeApi.sessions).toEqual([]);
  });

  it("matches the owner email without case or spaces", async () => {
    await otherWithPlan("active", "  Owner@Bravo.TEST ");
    expect(await redirectOf(() => chooseTierAction(foundation()))).toBe("/account?error=cannot_choose_tier");
  });

  it("refuses on the fake checkout path too", async () => {
    state.stripe = false;
    await otherWithPlan("active");
    expect(await redirectOf(() => chooseTierAction(foundation()))).toBe("/account?error=cannot_choose_tier");
    expect(state.fakeCreated).toEqual([]);
  });

  it("allows checkout when the other tenant's plan is canceled or never started, or belongs to another owner", async () => {
    const cases: Array<[Parameters<typeof otherWithPlan>[0], string]> = [
      ["canceled", EMAIL],
      ["claimed", EMAIL],
      ["active", "someone.else@bravo.test"],
    ];
    for (const [planState, ownerEmail] of cases) {
      state.stripeApi.sessions = [];
      state.stripeApi.saved = new Map();
      await otherWithPlan(planState, ownerEmail);
      expect(await redirectOf(() => chooseTierAction(foundation())), `${planState} ${ownerEmail}`).toMatch(/^\/checkout\/cs_test_created\d+$/);
    }
  });

  it("the tenant's own plan never counts as another tenant's", async () => {
    await seed(MINE, { state: "canceled", ownerEmail: EMAIL, tier: "foundation", activeSessionId: "cs_test_mineOld", live: false, canceledAt: "2026-10-10T00:00:00.000Z" });
    expect(await redirectOf(() => chooseTierAction(foundation()))).toMatch(/^\/checkout\/cs_test_created1$/);
  });

  it("Continue to Payment refuses a session opened before another tenant of the business started its plan", async () => {
    state.context = { sessionId: "cs_test_openedEarlier", tenantSlug: MINE, tier: "foundation", live: false, hostedUrl: "https://checkout.stripe.com/c/pay/cs_test_openedEarlier", createdAt: new Date().toISOString() };
    expect(await redirectOf(() => continueToPaymentAction("cs_test_openedEarlier"))).toBe("https://checkout.stripe.com/c/pay/cs_test_openedEarlier");
    await otherWithPlan("active");
    expect(await redirectOf(() => continueToPaymentAction("cs_test_openedEarlier"))).toBe("/checkout/cs_test_openedEarlier?error=checkout_failed");
  });
});

describe("two checkout requests at the same moment (issue #38)", () => {
  it("create at most one Stripe session: both requests land on the same summary page", async () => {
    const [a, b] = await Promise.all([redirectOf(() => chooseTierAction(foundation())), redirectOf(() => chooseTierAction(foundation()))]);
    expect(state.stripeApi.sessions).toHaveLength(1);
    expect(a).toBe("/checkout/cs_test_created1");
    expect(b).toBe("/checkout/cs_test_created1");
    // Both creates carried the one derived key; the second met it in flight (409) and got the saved answer on retry.
    const keys = state.stripeApi.keys;
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toMatch(/^cr_checkout_[0-9a-f]{64}$/);
    expect(state.stripeApi.conflicts).toBeGreaterThanOrEqual(1);
    expect((await loadSubscription(MINE)).state).toBe("claimed");
  });

  it("without the derived key the same scripted Stripe opens two sessions (the fake is not vacuous)", async () => {
    const stripe = billing.stripeBillingProvider();
    await Promise.all([stripe.createCheckoutSession({ tenantSlug: MINE, tier: "foundation" }), stripe.createCheckoutSession({ tenantSlug: MINE, tier: "foundation" })]);
    expect(state.stripeApi.sessions).toHaveLength(2);
  });

  it("a buyer who canceled and buys again gets a new session, not the old one's saved answer", async () => {
    expect(await redirectOf(() => chooseTierAction(foundation()))).toBe("/checkout/cs_test_created1");
    // The first session was paid and the plan later canceled: the record now names it.
    state.stripeApi.sessions = [];
    await seed(MINE, { state: "canceled", ownerEmail: EMAIL, tier: "foundation", activeSessionId: "cs_test_created1", live: false, canceledAt: new Date().toISOString() });
    expect(await redirectOf(() => chooseTierAction(foundation()))).toBe("/checkout/cs_test_created2");
    expect(new Set(state.stripeApi.keys).size).toBe(2);
  });
});
