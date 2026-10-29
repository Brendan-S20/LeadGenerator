import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PB1 at checkout: `chooseTierAction` and `continueToPaymentAction` refuse a
 * tenant the sale hold holds (every professional_b2b tenant, or one whose
 * pack cannot be read), before the subscription, the facts step or the
 * billing provider is touched. The refusal reuses the existing lines:
 * `cannot_choose_tier` on /account, `checkout_failed` on the summary.
 */

const hold = vi.hoisted(() => ({ held: true, calls: [] as string[] }));
const loadSubscription = vi.hoisted(() => vi.fn(async () => ({ state: "claimed" })));
const ensureBillingProvider = vi.hoisted(() => vi.fn());
const loadFactsGate = vi.hoisted(() => vi.fn(async () => ({ kind: "off" })));

// Issue #54's phone gate passes here; no-phone-refusal.test.ts covers the refusal.
vi.mock("@/app/_lib/accounts/phone-gate", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/phone-gate")>()),
  tenantHasPhone: async () => true,
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => ({ slug: "counsel-firm", accountId: "acct_c", email: "owner@counsel.test" }),
}));
vi.mock("@/app/_lib/billing/store", () => ({ loadSubscription, businessPlanHeldElsewhere: async () => false }));
vi.mock("@/app/_lib/billing/bootstrap", () => ({ ensureBillingProvider, currentFakeBilling: vi.fn() }));
vi.mock("@/app/_lib/accounts/fact-confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/fact-confirm")>()),
  loadFactsGate,
}));
vi.mock("@/app/_lib/billing/sale-hold", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/sale-hold")>()),
  saleHoldOf: async (slug: string) => {
    hold.calls.push(slug);
    return hold.held ? { held: true, why: "pack_held" } : { held: false };
  },
}));
vi.mock("@/app/_lib/billing/checkout-context", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/checkout-context")>()),
  checkoutContextForAccount: (sessionId: string, slug: string | null | undefined) =>
    slug ? { sessionId, tenantSlug: slug, tier: "foundation", createdAt: "2026-09-30T00:00:00.000Z", live: true, hostedUrl: "https://checkout.stripe.test/c/pay/cs_1" } : null,
}));

const { chooseTierAction } = await import("./actions");
const { continueToPaymentAction } = await import("@/app/control/checkout/actions");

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

const tierForm = () => {
  const form = new FormData();
  form.set("tier", "foundation");
  return form;
};

beforeEach(() => {
  hold.calls = [];
  loadSubscription.mockClear();
  ensureBillingProvider.mockClear();
  loadFactsGate.mockClear();
});

describe("PB1: checkout refuses a held tenant", () => {
  it("chooseTierAction: the existing not-available line, and nothing else is read or started", async () => {
    hold.held = true;
    expect(await redirectOf(() => chooseTierAction(tierForm()))).toBe("/account?error=cannot_choose_tier");
    expect(hold.calls).toEqual(["counsel-firm"]);
    expect(loadFactsGate).not.toHaveBeenCalled();
    expect(loadSubscription).not.toHaveBeenCalled();
    expect(ensureBillingProvider).not.toHaveBeenCalled();
  });

  it("chooseTierAction: an open tenant goes on to the facts step and the subscription", async () => {
    hold.held = false;
    await expect(chooseTierAction(tierForm())).rejects.toBeTruthy();
    expect(loadFactsGate).toHaveBeenCalledOnce();
    expect(loadSubscription).toHaveBeenCalledOnce();
    expect(ensureBillingProvider).toHaveBeenCalledOnce();
  });

  it("continueToPaymentAction: a held tenant never reaches the provider's page", async () => {
    hold.held = true;
    expect(await redirectOf(() => continueToPaymentAction("cs_1"))).toBe("/checkout/cs_1?error=checkout_failed");
    hold.held = false;
    expect(await redirectOf(() => continueToPaymentAction("cs_1"))).toBe("https://checkout.stripe.test/c/pay/cs_1");
  });
});

describe("PB1: the test-mode approve refuses a held tenant too", () => {
  it("approveCheckoutAction never completes a held tenant's checkout", async () => {
    const completeCheckout = vi.fn();
    const bootstrap = await import("@/app/_lib/billing/bootstrap");
    vi.mocked(bootstrap.currentFakeBilling).mockReturnValue({ completeCheckout } as never);
    const context = await import("@/app/_lib/billing/checkout-context");
    const spy = vi.spyOn(context, "checkoutContextForAccount");
    spy.mockReturnValue({ sessionId: "cs_1", tenantSlug: "counsel-firm", tier: "foundation", createdAt: "2026-09-30T00:00:00.000Z", live: false } as never);
    const { approveCheckoutAction } = await import("@/app/control/checkout/fake/[sessionId]/actions");
    hold.held = true;
    expect(await redirectOf(() => approveCheckoutAction("cs_1"))).toBe("/checkout/fake/cs_1?error=checkout_failed");
    expect(completeCheckout).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
