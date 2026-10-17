import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Issue #32: the fake's approve and the fake's page refuse wherever
 * `checkoutFakeAllowed` is false, before the session, the context or the
 * fake is read. No settle, no receipt, no state change; a redirect or a 404,
 * never a thrown error.
 */

const state = vi.hoisted(() => ({
  sessionReads: 0,
  fakeReads: 0,
  completed: [] as string[],
  sent: [] as unknown[],
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "localhost:3000", "x-forwarded-proto": "http" }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => {
    state.sessionReads++;
    return { slug: "alpha-roofing", email: "owner@alpha.test" };
  },
}));
vi.mock("@/app/_lib/billing/checkout-context", async (orig) => {
  const real = await orig<typeof import("@/app/_lib/billing/checkout-context")>();
  const ctx = { sessionId: "cs_test_fake_alpha", tenantSlug: "alpha-roofing", tier: "growth" as const, createdAt: "x", live: false };
  return { ...real, checkoutContextForAccount: (id: string) => (id === ctx.sessionId ? ctx : null), stripeCheckoutContextForAccount: async () => null };
});
vi.mock("@/app/_lib/billing/bootstrap", () => ({
  ensureBillingProvider: () => void state.fakeReads++,
  currentFakeBilling: () => {
    state.fakeReads++;
    return { completeCheckout: async (id: string) => void state.completed.push(id) };
  },
}));
vi.mock("@/app/_lib/billing/store", () => ({ loadSubscription: async (slug: string) => ({ slug }) }));
vi.mock("@/app/_lib/billing/sale-hold", () => ({ saleHoldOf: async () => ({ held: false }) }));
vi.mock("@/app/_lib/accounts/fact-confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/fact-confirm")>()),
  loadFactsGate: async () => ({ kind: "off" }),
}));
vi.mock("@/app/_lib/accounts/customer-notices", () => ({ buildReceiptMessage: async () => ({ ok: true, message: {} }) }));
vi.mock("@/app/_lib/accounts/customer-email", () => ({
  sendCustomerEmail: async (message: unknown) => {
    state.sent.push(message);
    return { ok: true };
  },
}));

const { approveCheckoutAction } = await import("./actions");
const { default: FakeCheckoutPage } = await import("./page");

async function outcome(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "rendered";
  } catch (err) {
    const e = err as Error & { to?: string };
    return e.to ?? e.message;
  }
}

beforeEach(() => {
  vi.stubEnv("DATA_BACKEND", "files");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("NODE_ENV", "test");
  Object.assign(state, { sessionReads: 0, fakeReads: 0, completed: [], sent: [] });
});
afterEach(() => vi.unstubAllEnvs());

const REFUSING_ENVS: ReadonlyArray<[string, Record<string, string>]> = [
  ["DATA_BACKEND=postgres", { DATA_BACKEND: "postgres" }],
  ["VERCEL=1", { VERCEL: "1" }],
  ["VERCEL_ENV=production", { VERCEL_ENV: "production" }],
  ["NODE_ENV=production", { NODE_ENV: "production" }],
];

describe("approveCheckoutAction fails closed (issue #32)", () => {
  it.each(REFUSING_ENVS)("%s: checkout_not_open, nothing read, nothing settled", async (_name, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    expect(await outcome(() => approveCheckoutAction("cs_test_fake_alpha"))).toBe("/account?error=checkout_not_open");
    expect(state.sessionReads).toBe(0);
    expect(state.fakeReads).toBe(0);
    expect(state.completed).toEqual([]);
    expect(state.sent).toEqual([]);
  });

  it("local dev and tests still settle through the fake", async () => {
    expect(await outcome(() => approveCheckoutAction("cs_test_fake_alpha"))).toBe("/account");
    expect(state.completed).toEqual(["cs_test_fake_alpha"]);
  });
});

describe("the fake checkout page fails closed (issue #32)", () => {
  // The refusals carry the cancel return, the one branch that would install the fake.
  const props = (q: { returned?: string } = { returned: "1" }) => ({ params: Promise.resolve({ sessionId: "cs_test_fake_alpha" }), searchParams: Promise.resolve(q) });

  it.each(REFUSING_ENVS)("%s: 404, the fake is never installed", async (_name, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    expect(await outcome(() => FakeCheckoutPage(props()))).toBe("NEXT_NOT_FOUND");
    expect(state.sessionReads).toBe(0);
    expect(state.fakeReads).toBe(0);
  });

  it("local dev and tests still render it", async () => {
    expect(await outcome(() => FakeCheckoutPage(props({})))).toBe("rendered");
  });
});
