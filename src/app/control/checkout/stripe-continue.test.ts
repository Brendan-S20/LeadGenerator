import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StripeCheckoutContext } from "@/lib/providers/billing";
import type { CheckoutContext } from "@/app/_lib/billing/checkout-context";

/**
 * The checkout summary's Continue for a Stripe session (ADR-0031). A Stripe
 * TEST session goes on to Stripe's own hosted test page, so a 4242 purchase
 * can run end to end; a fake test session never does (it settles through the
 * fake's approve); a session with no hosted page left, or no flag, is refused
 * to the summary's error line. The context of a Stripe session is read from
 * Stripe (`stripeCheckoutContextForAccount`), never from disk.
 */

const HOSTED = "https://checkout.stripe.com/c/pay/cs_test_c1Continue";

const state = vi.hoisted(() => ({ fileContext: null as CheckoutContext | null, stripeContext: null as CheckoutContext | null }));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => ({ slug: "alpha-roofing", accountId: "acct_a", email: "owner@alpha.test" }) }));
vi.mock("@/app/_lib/billing/sale-hold", () => ({ saleHoldOf: async () => ({ held: false }) }));
vi.mock("@/app/_lib/accounts/fact-confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/fact-confirm")>()),
  loadFactsGate: async () => ({ kind: "off" }),
}));
vi.mock("@/app/_lib/billing/checkout-context", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/checkout-context")>()),
  checkoutContextForAccount: () => state.fileContext,
  stripeCheckoutContextForAccount: async () => state.stripeContext,
}));

const { continueToPaymentAction } = await import("./actions");
const real = await vi.importActual<typeof import("@/app/_lib/billing/checkout-context")>("@/app/_lib/billing/checkout-context");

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

const ctx = (sessionId: string, overrides: Partial<CheckoutContext> = {}): CheckoutContext => ({
  sessionId,
  tenantSlug: "alpha-roofing",
  tier: "foundation",
  createdAt: "2026-10-17T00:00:00.000Z",
  live: false,
  hostedUrl: HOSTED,
  ...overrides,
});

beforeEach(() => {
  state.fileContext = null;
  state.stripeContext = null;
});

describe("continueToPaymentAction for a Stripe session", () => {
  it("a Stripe TEST session read from Stripe goes on to Stripe's hosted test page", async () => {
    state.stripeContext = ctx("cs_test_c1Continue");
    expect(await redirectOf(() => continueToPaymentAction("cs_test_c1Continue"))).toBe(HOSTED);
  });

  it("a fake test session never goes to a hosted page, even with one on record", async () => {
    state.fileContext = ctx("cs_test_fake_c1");
    expect(await redirectOf(() => continueToPaymentAction("cs_test_fake_c1"))).toBe("/checkout/cs_test_fake_c1?error=checkout_failed");
  });

  it("no hosted page left (paid or expired), no flag, or no context at all: refused to the error line", async () => {
    state.stripeContext = ctx("cs_test_c1Continue", { hostedUrl: undefined });
    expect(await redirectOf(() => continueToPaymentAction("cs_test_c1Continue"))).toBe("/checkout/cs_test_c1Continue?error=checkout_failed");
    state.stripeContext = ctx("cs_test_c1Continue", { live: null });
    expect(await redirectOf(() => continueToPaymentAction("cs_test_c1Continue"))).toBe("/checkout/cs_test_c1Continue?error=checkout_failed");
    state.stripeContext = null;
    expect(await redirectOf(() => continueToPaymentAction("cs_test_c1Continue"))).toBe("/checkout/cs_test_c1Continue?error=checkout_failed");
  });
});

describe("stripeCheckoutContextForAccount", () => {
  const STRIPE_ENV = { DATA_BACKEND: "postgres", STRIPE_SECRET_KEY: "sk_test_51FAKEkeyForTestsOnly0123456789" };
  const reader = (read: Partial<StripeCheckoutContext> = {}, fail = false) => {
    const calls: string[] = [];
    return {
      calls,
      async checkoutSessionContext(sessionId: string): Promise<StripeCheckoutContext> {
        calls.push(sessionId);
        if (fail) throw new Error("read failed");
        return { sessionId, tenantSlug: "alpha-roofing", tier: "foundation", live: false, status: "open", paid: false, hostedUrl: HOSTED, createdAt: new Date("2026-10-17T00:00:00.000Z"), ...read };
      },
    };
  };

  it("maps Stripe's own session for the signed-in account's tenant", async () => {
    const r = reader();
    expect(await real.stripeCheckoutContextForAccount("cs_test_c1Continue", "alpha-roofing", { env: STRIPE_ENV, reader: r })).toEqual(ctx("cs_test_c1Continue"));
    expect(r.calls).toEqual(["cs_test_c1Continue"]);
  });

  it("another tenant's session, a failed read, a fake id, a malformed id, or files mode: null", async () => {
    expect(await real.stripeCheckoutContextForAccount("cs_test_c1Continue", "alpha-roofing", { env: STRIPE_ENV, reader: reader({ tenantSlug: "beta-plumbing" }) })).toBeNull();
    expect(await real.stripeCheckoutContextForAccount("cs_test_c1Continue", "alpha-roofing", { env: STRIPE_ENV, reader: reader({}, true) })).toBeNull();
    expect(await real.stripeCheckoutContextForAccount("cs_test_c1Continue", null, { env: STRIPE_ENV, reader: reader() })).toBeNull();
    for (const [id, env] of [
      ["cs_test_fake_c1", STRIPE_ENV],
      ["../cs_test_c1", STRIPE_ENV],
      ["cs_test_c1Continue", { DATA_BACKEND: "files", STRIPE_SECRET_KEY: STRIPE_ENV.STRIPE_SECRET_KEY }],
      ["cs_test_c1Continue", { DATA_BACKEND: "postgres" }],
    ] as const) {
      const r = reader();
      expect(await real.stripeCheckoutContextForAccount(id, "alpha-roofing", { env, reader: r }), id).toBeNull();
      expect(r.calls, `${id} ${env.DATA_BACKEND}`).toEqual([]);
    }
  });

  it("a session with no hosted page left carries none", async () => {
    const read = await real.stripeCheckoutContextForAccount("cs_test_c1Continue", "alpha-roofing", { env: STRIPE_ENV, reader: reader({ status: "complete", hostedUrl: null }) });
    expect(read).not.toBeNull();
    expect(read!.hostedUrl).toBeUndefined();
  });
});
