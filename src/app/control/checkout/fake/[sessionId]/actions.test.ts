import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * TEST approve settles only the signed-in account's own session (security
 * review 2026-09-28, M3), and the receipt goes through the customer sender,
 * never the registry's email slot (M2).
 */

const state = vi.hoisted(() => ({
  session: { slug: "alpha-roofing", email: "owner@alpha.test" } as { slug: string; email: string } | null,
  completed: [] as string[],
  sent: [] as unknown[],
  contexts: {} as Record<string, { sessionId: string; tenantSlug: string; tier: "growth"; createdAt: string; live: boolean | null }>,
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "localhost:3000", "x-forwarded-proto": "http" }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => state.session }));
vi.mock("@/app/_lib/billing/checkout-context", async (orig) => {
  const real = await orig<typeof import("@/app/_lib/billing/checkout-context")>();
  return {
    ...real,
    loadCheckoutContext: (id: string) => state.contexts[id] ?? null,
    checkoutContextForAccount: (id: string, slug: string | null | undefined) => {
      const c = real.isCheckoutSessionId(id) ? state.contexts[id] : undefined;
      return c && slug && c.tenantSlug === slug ? c : null;
    },
  };
});
vi.mock("@/app/_lib/billing/bootstrap", () => ({
  currentFakeBilling: () => ({ completeCheckout: async (id: string) => void state.completed.push(id) }),
}));
vi.mock("@/app/_lib/billing/store", () => ({ loadSubscription: async (slug: string) => ({ slug }) }));
// PB1's sale hold, open: this suite's tenant is a roofer with no built site; PB1 is pinned in sale-hold-actions.test.ts.
vi.mock("@/app/_lib/billing/sale-hold", () => ({ saleHoldOf: async () => ({ held: false }) }));
// KK25-C1's facts gate, clear here: this suite is M3 and M2; the re-check is pinned in settle-confirmed.test.ts.
vi.mock("@/app/_lib/accounts/fact-confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/fact-confirm")>()),
  loadFactsGate: async () => ({ kind: "confirmed", factsVersion: "a".repeat(64), confirmedAt: "2026-09-30T00:00:00.000Z", rows: [] }),
}));
vi.mock("@/app/_lib/accounts/customer-notices", () => ({
  buildReceiptMessage: async (record: { slug: string }) => ({ ok: true, message: { to: "owner@alpha.test", template: "receipt", data: { slug: record.slug } } }),
}));
vi.mock("@/app/_lib/accounts/customer-email", () => ({
  sendCustomerEmail: async (message: unknown) => {
    state.sent.push(message);
    return { ok: true };
  },
}));

const { approveCheckoutAction } = await import("./actions");

async function redirectOf(run: () => Promise<void>): Promise<string> {
  try {
    await run();
  } catch (err) {
    return (err as { to: string }).to;
  }
  throw new Error("no redirect");
}

beforeEach(() => {
  state.session = { slug: "alpha-roofing", email: "owner@alpha.test" };
  state.completed = [];
  state.sent = [];
  state.contexts = {
    cs_test_fake_alpha: { sessionId: "cs_test_fake_alpha", tenantSlug: "alpha-roofing", tier: "growth", createdAt: "x", live: false },
    cs_test_fake_beta: { sessionId: "cs_test_fake_beta", tenantSlug: "beta-plumbing", tier: "growth", createdAt: "x", live: false },
  };
});

describe("approveCheckoutAction", () => {
  it("settles the signed-in account's own test session and sends the receipt through the customer sender", async () => {
    expect(await redirectOf(() => approveCheckoutAction("cs_test_fake_alpha"))).toBe("/account");
    expect(state.completed).toEqual(["cs_test_fake_alpha"]);
    expect(state.sent).toHaveLength(1);
  });

  it("another tenant's session id settles nothing", async () => {
    const to = await redirectOf(() => approveCheckoutAction("cs_test_fake_beta"));
    expect(to).toBe("/checkout/fake/cs_test_fake_beta?error=checkout_failed");
    expect(state.completed).toEqual([]);
    expect(state.sent).toEqual([]);
  });

  it("signed out, or a malformed id, settles nothing", async () => {
    state.session = null;
    expect(await redirectOf(() => approveCheckoutAction("cs_test_fake_alpha"))).toContain("error=checkout_failed");
    state.session = { slug: "alpha-roofing", email: "owner@alpha.test" };
    expect(await redirectOf(() => approveCheckoutAction("../cs_test_fake_alpha"))).toContain("error=checkout_failed");
    expect(state.completed).toEqual([]);
  });
});
