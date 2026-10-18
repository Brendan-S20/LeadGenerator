import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Issue #32: the summary page's cancel return (`returned=1`) reads the
 * session's status through the registry, which only the fake fills. Where
 * `checkoutFakeAllowed` is false nothing is installed and nothing is read:
 * the page renders with no "you left" line, as on any failed read.
 */

const state = vi.hoisted(() => ({ ensured: 0, providerReads: 0 }));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => ({ slug: "alpha-roofing" }) }));
vi.mock("@/app/_lib/billing/checkout-context", async (orig) => {
  const real = await orig<typeof import("@/app/_lib/billing/checkout-context")>();
  const ctx = { sessionId: "cs_test_fake_alpha", tenantSlug: "alpha-roofing", tier: "growth" as const, createdAt: "x", live: false };
  return { ...real, checkoutContextForAccount: (id: string) => (id === ctx.sessionId ? ctx : null), stripeCheckoutContextForAccount: async () => null };
});
vi.mock("@/app/_lib/billing/bootstrap", () => ({ ensureBillingProvider: () => void state.ensured++ }));
vi.mock("@/lib/providers", async (orig) => ({
  ...(await orig<typeof import("@/lib/providers")>()),
  providers: () => {
    state.providerReads++;
    return { billing: { checkoutSessionStatus: async () => "open" } };
  },
}));

const { renderCheckoutPage } = await import("./checkout-page");

const noop = async () => undefined;
const render = () => renderCheckoutPage({ sessionId: "cs_test_fake_alpha", q: { returned: "1" }, approve: noop, continueToPayment: noop });

beforeEach(() => {
  vi.stubEnv("DATA_BACKEND", "files");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("NODE_ENV", "test");
  Object.assign(state, { ensured: 0, providerReads: 0 });
});
afterEach(() => vi.unstubAllEnvs());

describe("renderCheckoutPage returned branch (issue #32)", () => {
  it.each([
    ["DATA_BACKEND=postgres", { DATA_BACKEND: "postgres" }],
    ["VERCEL=1", { VERCEL: "1" }],
    ["NODE_ENV=production", { NODE_ENV: "production" }],
  ] as const)("%s: no fake installed, no provider read, no line", async (_name, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const page = (await render()) as { props: { leftLine: string | null } };
    expect(page.props.leftLine).toBeNull();
    expect(state.ensured).toBe(0);
    expect(state.providerReads).toBe(0);
  });

  it("local dev and tests still read the fake's status", async () => {
    const page = (await render()) as { props: { leftLine: string | null } };
    expect(page.props.leftLine).not.toBeNull();
    expect(state.ensured).toBe(1);
  });
});
